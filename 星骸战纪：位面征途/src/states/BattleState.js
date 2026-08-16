/**
 * BattleState.js
 * -----------------------------------------------------------------------------
 * 战斗主状态。对应设计文档 §7 战斗系统详解。
 *
 * 核心职责：
 *   1. 初始化本场战斗（敌人实例化、玩家属性计算、AV 系统初始化）
 *   2. AV 主循环推进
 *   3. 行动前结算（DoT/HP 回复/护盾衰减/Break 检查）
 *   4. 行动执行（玩家选择/敌人 AI）
 *   5. 行动后结算（AV 重置/Boss 管切换/胜负检查/超时检查）
 *   6. 终结技插队监听
 *   7. 自动战斗与加速模式
 *
 * 数据流：
 *   payload: { stageId, planeId, profile, levelSystem, runState }
 *   done: (nextState, payload) => 切换状态
 *
 * 状态机：
 *   BATTLE → BUFF_SHOP（胜利）
 *   BATTLE → BATTLE（重试本场，名刀保命后）
 *   BATTLE → GAME_OVER（PilotHP ≤ 0 且名刀已用尽）
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { ActionValueSystem, UnitType } from '../core/ActionValueSystem.js?v=20260817_06';
import { instantiateEnemy, rollEnemyModifiers, rollPlayerModifiers, extractEnemyDebuffBuffs } from '../core/EnemyScaler.js?v=20260817_06';
import {
  calcDirectDamage, calcBreakDamage, calcBreakBonusDamage, calcBreakAttackDamage,
  calcDotDamage, calcDotTransfer, calcHeal, applyHeal,
  calcShield, applyShield, applyDamage, calcEnemyRegen,
  calcFailPenalty, calcRemainingHpRatio,
} from '../core/DamageEngine.js?v=20260817_06';
import {
  createDefaultPlayerStats, applyLevelBuffs, applyDifficultyModifiers, applyShopBuffs,
  computePlayerStats, clampSp, clampEnergy,
} from '../core/PlayerProfile.js?v=20260817_06';
import {
  getTanks, getTank, getEnemy, getStage, getBattleTimeout, getSkillPoint, getEnergy,
  getBossPhaseGifts, getBalance, getPilotHp, getNameSaber, getAutoBattle, getSpeedMode, getFxFeel,
  getCoinSystem, getDifficulty,
} from '../core/configLoader.js?v=20260817_06';
import { Rng, clamp } from '../utils/utils.js?v=20260817_06';
import { screenToLogical } from '../utils/UiKit.js?v=20260817_06';
import { BattleRenderer } from '../render/BattleRenderer.js?v=20260817_06';
import { AutoBattleAI } from '../core/AutoBattleAI.js?v=20260817_06';
import { SoundManager } from '../utils/SoundManager.js?v=20260817_06';

// 战斗阶段
const Phase = Object.freeze({
  INTRO:           'intro',           // 战斗开场演出
  WAITING_INPUT:   'waiting_input',   // 等待玩家选择行动
  ENEMY_THINKING:  'enemy_thinking',  // 敌人 AI 思考
  ACTION_PLAYING:  'action_playing',  // 行动演出中
  ULTIMATE_PLAYING:'ultimate_playing',// 终结技演出中
  BOSS_PHASE_BREAK:'boss_phase_break',// Boss 管血切换
  WAVE_TRANSITION: 'wave_transition', // 波次切换
  VICTORY:         'victory',         // 胜利结算
  DEFEAT:          'defeat',          // 失败结算
  TIMEOUT:         'timeout',         // 超时失败
  GAME_OVER:       'game_over',       // 真·Game Over（pilotHp 归零）
});

export class BattleState extends GameState {
  constructor() {
    super();
    this.renderer = new BattleRenderer();
    this.ai = new AutoBattleAI();
    this.rng = new Rng();
    this.reset();
  }

  reset() {
    this.phase = Phase.INTRO;
    this.phaseTimer = 0;
    this.stage = null;
    this.plane = null;
    this.profile = null;
    this.levelSystem = null;
    this.runState = null;
    this.playerStats = null;

    // 双坦
    this.mainTank = null;
    this.supportTank = null;
    this.mainTankData = null;
    this.supportTankData = null;

    // 共用池
    this.battleHp = 0;
    this.maxBattleHp = 0;
    this.shield = 0;
    this.sp = 0;
    this.actionCount = 0;
    this.actionLimit = 30;

    // 总伤害累计（每次攻击/击破/DOT 结算都会累加，用于 HUD 显示「总伤害：xxxx」）
    this.totalDamageDealt = 0;

    // 敌人
    this.enemies = [];
    this.waves = [];
    this.currentWaveIndex = 0;
    this.bossPhaseIndex = 0; // 当前 Boss 管血（0=第一管）
    this.bossPhaseCount = 1;

    // AV 系统
    this.av = null;

    // 自动战斗/加速
    this.autoBattle = false;
    this.speedMode = 1;
    this.thinkTimer = 0;

    // 手动输入：技能选择 → 目标选择
    this.selectedSkill = null;

    // 终结技插队
    this.ultimateQueue = [];
    this.ultimatePlaying = null;

    // 当前行动者
    this.currentActor = null;
    this.pendingAction = null;

    // 演出队列
    this.animationQueue = [];
    this.currentAnimation = null;

    // 事件日志（飘字/特效）
    this.floatingTexts = [];
    this.effects = [];

    // 结果
    this.result = null;

    // 暂停（独立于 phase，true 时冻结所有推进）
    this.paused = false;
  }

  enter(ctx, done, payload, gameCtx) {
    super.enter(ctx, done, payload, gameCtx);
    this.reset();

    const p = payload || {};
    this.stage = p.stage || null;
    this.plane = p.plane || null;
    // profile/pilotHp/coins 是 HUD 必需，优先 payload 传入，没有则从 gameCtx 拿，再没有则兜底一个空结构避免报错
    if (p.profile) {
      this.profile = p.profile;
    } else if (gameCtx && gameCtx.profile) {
      this.profile = gameCtx.profile;
    } else {
      this.profile = { pilotHp: 100, pilotHpMax: 100, coins: 0, exp: 0 };
    }
    this.levelSystem = p.levelSystem || (gameCtx && gameCtx.levelSystem) || null;
    this.runState = p.runState || (gameCtx && gameCtx.run && gameCtx.run.runState) || null;

    this._initBattle();
    this._bindInput();
  }

  _bindInput() {
    this._onMouseDown = (e) => this._handleMouseDown(e);
    this._onTouchStart = (e) => {
      if (e.touches && e.touches.length > 0) {
        e.preventDefault();
        this._handleMouseDown(e.touches[0]);
      }
    };
    const canvas = this.ctx.canvas;
    canvas.addEventListener('mousedown', this._onMouseDown);
    canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
  }

  _unbindInput() {
    if (!this._onMouseDown) return;
    const canvas = this.ctx.canvas;
    canvas.removeEventListener('mousedown', this._onMouseDown);
    canvas.removeEventListener('touchstart', this._onTouchStart);
    this._onMouseDown = null;
    this._onTouchStart = null;
  }

  _handleMouseDown(e) {
    const { x, y } = screenToLogical(this.ctx.canvas, e);

    // 0) 暂停弹窗按钮命中（优先级最高：暂停期间只能点弹窗）
    if (this.paused) {
      const rects = this._getPauseDialogRects();
      for (const r of rects) {
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
          if (r.action === 'resume') this.togglePause();
          else if (r.action === 'restart') this._restartBattle();
          else if (r.action === 'exit') this._exitToMainMenu();
          return;
        }
      }
      return; // 暂停期间除了弹窗，其它所有按钮都不响应
    }

    // 1) HUD 按钮（退出 / AUTO / 倍速 / 暂停）—— 任何时候可点
    if (this.hudBtnRects) {
      for (const r of this.hudBtnRects) {
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
          if (r.action === 'auto') this.toggleAutoBattle();
          else if (r.action === 'speed') this.cycleSpeedMode();
          else if (r.action === 'exit') this._exitToMainMenu();
          else if (r.action === 'pause') this.togglePause();
          return;
        }
      }
    }

    // 仅在 WAITING_INPUT 阶段处理技能/目标选择
    if (this.phase !== Phase.WAITING_INPUT) return;

    // 2) 技能按钮
    if (this.skillBtnRects && !this.selectedSkill) {
      for (const r of this.skillBtnRects) {
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
          const tank = r.tankSlot === 'main' ? this.mainTank : this.supportTank;
          if (!this._canUseSkill(r.tankSlot, r.type)) return;
          // 终结技：无需选目标，直接释放
          if (r.type === 'ultimate') {
            this.selectedSkill = null;
            this.playerChooseAction(r.tankSlot, 'ultimate', 'all');
          } else {
            this.selectedSkill = { type: r.type, tankSlot: r.tankSlot };
          }
          return;
        }
      }
    }

    // 3) 目标选择（已选技能后点击敌人）
    if (this.selectedSkill && this.enemyRects) {
      for (const r of this.enemyRects) {
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
          const sel = this.selectedSkill;
          this.selectedSkill = null;
          this.playerChooseAction(sel.tankSlot, sel.type, r.enemyId);
          return;
        }
      }
      // 点击空白处取消选择
      this.selectedSkill = null;
    }
  }

  _canUseSkill(tankSlot, skillType) {
    const tank = tankSlot === 'main' ? this.mainTank : this.supportTank;
    if (!tank) return false;
    if (skillType === 'basic') return true;
    if (skillType === 'skill') {
      const spCostReduce = Math.max(0, this.playerStats.spCostReduce || 0);
      const actualCost = Math.max(0, getSkillPoint().skillCost - spCostReduce);
      return this.sp >= actualCost;
    }
    if (skillType === 'ultimate') return tank.energy >= tank.energyMax;
    return false;
  }

  _initBattle() {
    // 兜底：runState 可能为空（直接 goto('battle') 未传 payload）
    const rs = this.runState || {};
    const profile = this.profile || { pilotHp: 100, pilotHpMax: 100, coins: 0, exp: 0 };
    let stage = this.stage || { waves: [[]], type: 'normal', stageId: 'debug' };
    // 若 waves 为空数组，塞一个最小调试关卡，保证 AV 系统有敌人和战斗可跑
    if (!stage.waves || !Array.isArray(stage.waves) || stage.waves.length === 0 ||
        (stage.waves.length === 1 && (!stage.waves[0].enemies || stage.waves[0].enemies.length === 0))) {
      stage = {
        ...stage,
        type: stage.type || 'normal',
        stageId: stage.stageId || 'debug_stage',
        waves: [{
          enemies: [
            { ref: 'fallback_enemy_1' },
            { ref: 'fallback_enemy_2' },
          ],
        }],
      };
    }
    this.stage = stage;
    const enemyModifierIds = rs.enemyModifierIds || [];
    const playerModifierIds = rs.playerModifierIds || [];
    this.playerStats = computePlayerStats(profile, this.levelSystem, playerModifierIds);

    // 2. 加载坦克数据：如果 profile 没带坦克 ID（debug/跳转），用全局默认主辅坦
    let mainTankId = profile.mainTankId;
    let supportTankId = profile.supportTankId;
    if (!mainTankId || !supportTankId) {
      const tanks = getTanks();
      if (!mainTankId) mainTankId = (tanks.find(t => t.role === 'damage') || tanks[0])?.id;
      if (!supportTankId) supportTankId = (tanks.find(t => t.role === 'support') || tanks[1] || tanks[0])?.id;
    }
    this.mainTankData = getTank(mainTankId);
    this.supportTankData = getTank(supportTankId);
    if (!this.mainTankData || !this.supportTankData) {
      // 再兜底：坦克定义找不到，临时造一个最小可用实例占位，避免后续构造坦克时报错
      const fakeBase = {
        id: 'fallback', name: '备用', tagline: '-', role: 'damage', art: { color: '#888' },
        baseStats: { atk: 10, spd: 100, critRate: 0, critDmg: 1, hp: 100, def: 0, breakPower: 0, dotPower: 0, healPower: 0, shieldPower: 0 },
        basic: { name: '普攻', desc: '-', type: 'single', dmgMul: 1 },
        skill: { name: '战技', desc: '-', type: 'single', dmgMul: 1, spCost: 1 },
        ultimate: { name: '终结技', desc: '-', type: 'single', dmgMul: 1 },
      };
      this.mainTankData = this.mainTankData || { ...fakeBase };
      this.supportTankData = this.supportTankData || { ...fakeBase, role: 'support' };
    }

    // 3. 初始化共用池
    const bal = getBalance();
    this.maxBattleHp = this.playerStats.maxBattleHp || 1000;
    this.battleHp = this.maxBattleHp;
    this.shield = this.playerStats.shieldBonus || 0;
    this.sp = getSkillPoint().start + (this.playerStats.spStartBonus || 0);
    this.sp = clampSp(this.sp);

    // 4. 初始化双坦实例
    this.mainTank = this._createTankInstance(this.mainTankData, 'main');
    this.supportTank = this._createTankInstance(this.supportTankData, 'support');

    // 5. 实例化敌人
    this.waves = stage.waves || [];
    this.currentWaveIndex = 0;
    this._spawnWave(0);

    // 6. 行动数上限（stage 空时兜底普通关卡值）
    const timeout = getBattleTimeout();
    const sType = stage.type;
    this.actionLimit = sType === 'boss' ? timeout.bossPerPhase
                     : (sType === 'elite' || sType === 'advanced') ? timeout.advancedStage
                     : timeout.normalStage;

    // 6.1 Boss 管血数：从关卡配置读取（stages.json 中 boss 关卡的 bossPhaseCount 字段）
    if (sType === 'boss' && stage.bossPhaseCount) {
      this.bossPhaseCount = stage.bossPhaseCount;
    } else {
      this.bossPhaseCount = 1;
    }
    this.bossPhaseIndex = 0;

    // 7. AV 系统
    this.av = new ActionValueSystem();
    if (this.mainTank) this.av.register({ id: 'main', type: UnitType.MAIN_TANK, spd: this.mainTank.spd || 100, alive: true });
    if (this.supportTank) this.av.register({ id: 'support', type: UnitType.SUPPORT_TANK, spd: this.supportTank.spd || 100, alive: true });
    for (const e of this.enemies) {
      const avPush = e.baseStats && e.baseStats.avPushOnSpawn || 0;
      this.av.register({ id: e.uid, type: UnitType.ENEMY, spd: (e.baseStats && e.baseStats.spd) || 100, alive: true }, avPush * 100);
    }

    // 8. 自动战斗/加速
    const autoCfg = getAutoBattle();
    this.autoBattle = !!autoCfg.defaultOn;
    this.speedMode = getSpeedMode().default;

    // 9. 进入开场
    this.phase = Phase.INTRO;
    this.phaseTimer = 0;

    // 自动战斗接管判断
    this._checkAutoBattleTakeover();
  }

  _createTankInstance(tankData, slot) {
    const energyCfg = getEnergy();
    const balanceCfg = getBalance();
    const initEnergy = energyCfg.init + (this.playerStats.energyStartBonus || 0);
    const baseMaxHp = this.playerStats.maxBattleHp || balanceCfg.battleBaseMaxHp || 10000;
    // 辅助坦克额外血量加成
    const hpBonus = balanceCfg.supportHpBonus || 1481;
    const maxHp = slot === 'support' ? baseMaxHp + hpBonus : baseMaxHp;

    const planeId = (this.plane && this.plane.id) ? this.plane.id : (this.profile.planeIndex + 1);
    // 方案B：伤害加成——每位面 ×3^(p-1)（位面1=1倍，位面2=3倍，位面3=9倍），从×2^(p-1)增强
    const planeDamageMul = Math.pow(3, planeId - 1);
    const stageType = (this.stage && this.stage.type) || 'normal';
    // 方案B：Boss 关卡额外 ×30（玩家加强，配合Boss HP压缩），从×11增强
    const bossDamageMul = stageType === 'boss' ? 30 : 1;
    const totalDamageMul = planeDamageMul * bossDamageMul;

    // 方案B：位面毒爆系数分段（位面1=1×不加成，位面2=4×，位面3=10×）——解决P1秒杀+P3过慢
    let planeDetonateMul;
    if (planeId <= 1) planeDetonateMul = 1;
    else if (planeId === 2) planeDetonateMul = 4;
    else planeDetonateMul = 10;  // planeId >= 3

    // spd：坦克自身 spd（来自 tankData.baseStats.spd）+ 玩家 buff 加成（playerStats.spd - 100）
    // 这样不同坦克可有不同基础速度（如主战 160、辅助 120），同时保留商店/等级 buff 对 spd 的提升
    const playerSpdBonus = (this.playerStats.spd || 100) - 100;
    const tankSpd = (tankData.baseStats.spd || 100) + playerSpdBonus;

    const tankInstance = {
      ...tankData,
      slot,
      atk: this.playerStats.atk,
      spd: tankSpd,
      critRate: this.playerStats.critRate,
      critDmg: this.playerStats.critDmg,
      breakPower: this.playerStats.breakPower + (tankData.baseStats.breakPower || 0),
      dotPower: this.playerStats.dotPower + (tankData.baseStats.dotPower || 0),
      dotStackOnHit: (tankData.baseStats.dotStackOnHit || 0),
      healPower: this.playerStats.healPower + (tankData.baseStats.healPower || 0),
      shieldPower: this.playerStats.shieldPower + (tankData.baseStats.shieldPower || 0),
      damageMul: totalDamageMul,
      planeDetonateMul,
      dotTransferRatio: this.playerStats.dotTransferRatio || 24,
      energy: clampEnergy(initEnergy),
      energyMax: energyCfg.max,
      cooldowns: {},
      alive: true,
      hp: maxHp,
      maxHp: maxHp,
    };
    // ★数值平衡日志：坦克实例化最终参数（用于校验位面加成、Boss加成、玩家buff叠加是否正确）
    console.log(`[BattleState][Tank-Init] 坦克实例化：slot=${slot} name=${tankData.name} school=${tankData.school} role=${tankData.role}`);
    console.log(`[BattleState][Tank-Init]   最终数值：atk=${tankInstance.atk} spd=${tankInstance.spd} critRate=${(tankInstance.critRate*100).toFixed(0)}% critDmg=${tankInstance.critDmg} breakPower=${tankInstance.breakPower} dotPower=${tankInstance.dotPower}`);
    console.log(`[BattleState][Tank-Init]   倍率合成：planeId=${planeId} planeDamageMul=${planeDamageMul}(=2^${planeId-1}) bossDamageMul=${bossDamageMul}(stageType=${stageType}) → totalDamageMul=${totalDamageMul} planeDetonateMul=${planeDetonateMul}`);
    console.log(`[BattleState][Tank-Init]   血量：maxHp=${maxHp} (baseMaxHp=${baseMaxHp} ${slot==='support'?`+ supportHpBonus=${hpBonus}`:''}) energy=${tankInstance.energy}/${tankInstance.energyMax}`);
    return tankInstance;
  }

  _spawnWave(waveIndex) {
    const wave = this.waves[waveIndex];
    if (!wave) { this.enemies = []; return; }
    const planeId = this.plane?.id ?? 1;
    const profileDiff = this.profile?.difficulty ?? 'normal';
    const stageIndex = Math.max(0, (this.stage?.stage || 1) - 1);
    this.enemies = wave.enemies.map((e, i) => {
      const enemyBase = getEnemy(e.ref) || {
        uid: 'fallback_enemy', name: '敌人', role: 'attacker', art: { color: '#777' },
        baseStats: { hp: 100, atk: 5, spd: 80, toughness: 20 },
        actions: [{ type: 'attack', dmgMul: 1 }],
      };
      const debuffBuffs = this.profile?.playerBuffs ? extractEnemyDebuffBuffs(this.profile.playerBuffs) : [];
      const enemyModifierIds = this.runState?.enemyModifierIds || [];
      let inst;
      try {
        inst = instantiateEnemy(enemyBase, planeId, profileDiff, enemyModifierIds, debuffBuffs, stageIndex);
      } catch(e) {
        inst = {
          baseStats: enemyBase.baseStats,
          modifiers: [],
          maxToughness: enemyBase.baseStats.toughness || 0,
        };
      }

      // 继承 DoT（如果是第 2 波）
      let inheritedDotStacks = 0;
      if (waveIndex > 0 && this._previousWaveMaxDot) {
        inheritedDotStacks = Math.floor(this._previousWaveMaxDot * 0.5);
      }

      const uid = `${e.ref}_${i}`;
      const enemyInstance = {
        uid,
        refId: e.ref,
        ...inst,
        hp: inst.baseStats.hp,
        maxHp: inst.baseStats.hp,
        toughness: inst.baseStats.toughness,
        maxToughness: inst.baseStats.toughness,
        isBroken: false,
        stunTurns: 0,
        dotStacks: inheritedDotStacks > 0 ? [{ school: this.mainTankData.school, count: inheritedDotStacks }] : [],
        statuses: [],
        alive: true,
        currentActionIndex: 0,
        chargePending: false,
      };
      // ★数值平衡日志：敌人实例化最终参数（用于校验难度缩放、位面缩放、关卡缩放是否合理）
      const isBoss = !!enemyBase.isBoss;
      console.log(`[BattleState][Enemy-Init] 敌人实例化：uid=${uid} name=${enemyBase.name} isBoss=${isBoss} ref=${e.ref}`);
      console.log(`[BattleState][Enemy-Init]   缩放参数：plane=${planeId} difficulty=${profileDiff} stageIndex=${stageIndex}（stage=${stageIndex+1}）`);
      console.log(`[BattleState][Enemy-Init]   最终数值：HP=${enemyInstance.maxHp} ATK=${inst.baseStats.atk} 韧性=${enemyInstance.maxToughness} SPD=${inst.baseStats.spd}`);
      // 输出缩放过程：根据 scaleEnemy 方案B公式反推
      const diffCfg = getDifficulty();
      const diffLevel = diffCfg?.levels?.[profileDiff] || {};
      const baseStats = enemyBase.baseStats || {};
      const planeHPMul = Math.pow(5, planeId - 1);   // 方案B：10→5
      const planeATKMul = Math.pow(1.2, planeId - 1);
      const stageHPMul = Math.pow(1.3, stageIndex);
      const stageATKMul = Math.pow(1.1, stageIndex);
      const hpScaling = diffLevel.hpScaling ?? 1;
      const atkScaling = diffLevel.atkScaling ?? 1;
      if (isBoss) {
        console.log(`[BattleState][Enemy-Init]   Boss缩放公式(方案B)：HP = ${baseStats.hp}×20×${planeHPMul}(plane)×${hpScaling}(diff) = ${Math.round(baseStats.hp*20*planeHPMul*hpScaling)} | ATK = ${baseStats.atk}×${stageATKMul.toFixed(2)}(stage)×${planeATKMul.toFixed(2)}(plane)×${atkScaling}(diff)×2.5 = ${Math.round(baseStats.atk*stageATKMul*planeATKMul*atkScaling*2.5)}`);
      } else {
        console.log(`[BattleState][Enemy-Init]   普通敌人缩放公式(方案B)：HP = ${baseStats.hp}×${stageHPMul.toFixed(2)}(stage)×${planeHPMul}(plane)×${hpScaling}(diff) = ${Math.round(baseStats.hp*stageHPMul*planeHPMul*hpScaling)} | ATK = ${baseStats.atk}×${stageATKMul.toFixed(2)}(stage)×${planeATKMul.toFixed(2)}(plane)×${atkScaling}(diff)×2.5 = ${Math.round(baseStats.atk*stageATKMul*planeATKMul*atkScaling*2.5)}`);
      }
      return enemyInstance;
    });
  }

  update(dtMs) {
    super.update(dtMs);
    // 暂停时仅渲染，不推进任何战斗逻辑（包括 phaseTimer、演出、飘字、AV）
    if (this.paused) return;

    try {
      const effDt = this._getEffectiveDt(dtMs);
      this.phaseTimer += effDt;

      // 更新演出队列
      this._updateAnimations(effDt);

      // 更新飘字/特效
      this._updateFloatingTexts(effDt);

      // 终结技插队优先
      if (this.ultimateQueue.length > 0 && this.phase !== Phase.ULTIMATE_PLAYING) {
        this._playNextUltimate();
        return;
      }

      switch (this.phase) {
        case Phase.INTRO:
          if (this.phaseTimer >= 800) {
            this._enterMainLoop();
          }
          break;

        case Phase.WAITING_INPUT:
          // 等待玩家选择行动（或自动战斗接管）
          if (this.autoBattle) {
            this.thinkTimer += effDt;
            const thinkDelay = getAutoBattle().thinkDelayMs / this.speedMode;
            if (this.thinkTimer >= thinkDelay) {
              this.thinkTimer = 0;
              this._autoBattleAct();
            }
          }
          break;

        case Phase.ENEMY_THINKING:
          if (this.phaseTimer >= 200 / this.speedMode) {
            this._enemyAct();
          }
          break;

        case Phase.ACTION_PLAYING:
          if (!this.currentAnimation || this.phaseTimer > 10000) {
            this._finishAction();
          }
          break;

        case Phase.ULTIMATE_PLAYING:
          if (!this.currentAnimation || this.phaseTimer > 10000) {
            this._finishUltimate();
          }
          break;

        case Phase.BOSS_PHASE_BREAK:
          if (this.phaseTimer >= 1500) {
            this._finishBossPhaseBreak();
          }
          break;

        case Phase.WAVE_TRANSITION:
          if (this.phaseTimer >= 800) {
            this._finishWaveTransition();
          }
          break;

        case Phase.VICTORY:
          if (this.phaseTimer >= 1500) {
            this._exitToBuffShop();
          }
          break;

        case Phase.DEFEAT:
        case Phase.TIMEOUT:
          if (this.phaseTimer >= 1500) {
            // 失败但仍能继续（扣血后）：走和胜利一样的流程 → 商店 → 下一关
            this._exitToBuffShop();
          }
          break;

        case Phase.GAME_OVER:
          if (this.phaseTimer >= 1500) {
            // 真·Game Over（pilotHp 归零且无名刀）：走失败结束流程
            this._exitAfterDefeat();
          }
          break;

        default:
          // 未知 Phase：自动回退到 WAITING_INPUT 防卡死
          if (this.phaseTimer > 3000) {
            console.warn('[BattleState] 未知 Phase，自动回退到 WAITING_INPUT');
            this.phase = Phase.WAITING_INPUT;
            this.phaseTimer = 0;
            this._advanceToNextActor();
          }
          break;
      }
    } catch (e) {
      // 全局异常捕获：记录日志并尝试推进到下一阶段防卡死
      console.error('[BattleState] update 循环异常：', e);
      try {
        if (!this._updateErrorCount) this._updateErrorCount = 0;
        this._updateErrorCount += 1;
        if (this._updateErrorCount <= 3) {
          // 前 3 次异常尝试推进到下一角色
          this.phase = Phase.WAITING_INPUT;
          this.phaseTimer = 0;
          this.currentAnimation = null;
          this._advanceToNextActor();
        } else if (this.phaseTimer >= 1500) {
          // 异常过多：直接结算离开战斗（避免永久卡死）
          if (this.phase !== Phase.VICTORY && this.phase !== Phase.GAME_OVER) {
            this._endBattle('victory');
          }
        }
      } catch (e2) {
        console.error('[BattleState] 异常恢复失败：', e2);
      }
    }
  }

  _getEffectiveDt(dtMs) {
    // 加速模式只压缩演出时长，不影响 AV 推进逻辑
    // 但为简化实现，update 内的 timer 都按 speedMode 缩放（AV 逻辑不在此处推进）
    return dtMs * this.speedMode;
  }

  _enterMainLoop() {
    this._advanceToNextActor();
  }

  _advanceToNextActor() {
    // AV 系统驱动：调用 av.advance() 获取下一个行动者
    // 同时归零时按优先级排序：主坦 > 辅坦 > 敌人（敌人内部按 spd 降序）
    if (!this.av) {
      console.warn('[BattleState][AV] av 未初始化，兜底判败');
      this._endBattle('defeat');
      return;
    }

    // [DEBUG] 打印推进前的全局 AV 状态
    if (this.av.debugSnapshot) {
      console.log('[BattleState][AV] --- advance 前快照 ---', this.av.debugSnapshot());
    }

    let next = this.av.advance();
    // 跳过已死单位（AV 可能返回 alive=false 的单位）
    let safety = 24;
    let skipCount = 0;
    while (next && !this._isUnitAlive(next) && safety-- > 0) {
      console.log(`[BattleState][AV] 跳过已死单位: id=${next.id} type=${next.type} alive=false`);
      next = this.av.advance();
      skipCount++;
    }

    if (!next) {
      console.log(`[BattleState][AV] advance 返回空，skipCount=${skipCount}，判定胜负`);
      // 无存活单位：判定胜负
      if (this.enemies.every(e => !e.alive)) {
        if (this.waves.length > 1 && this.currentWaveIndex < this.waves.length - 1) {
          console.log(`[BattleState][AV] 波次 ${this.currentWaveIndex+1} 清空，进入下一波 WAVE_TRANSITION`);
          this.ultimateQueue.length = 0;
          this._previousWaveMaxDot = this._getMaxDotStack();
          this.currentWaveIndex += 1;
          this.phase = Phase.WAVE_TRANSITION;
          this.phaseTimer = 0;
          return;
        }
        console.log('[BattleState][AV] 全部敌人清空，判 victory');
        this._endBattle('victory');
      } else {
        console.log('[BattleState][AV] 玩家单位全灭，判 defeat');
        this._endBattle('defeat');
      }
      return;
    }

    console.log(`[BattleState][AV] 下一行动者: id=${next.id} type=${next.type} 推进跳过数=${skipCount}`);
    if (next.type === UnitType.ENEMY) {
      const enemy = this.enemies.find(e => e.uid === next.id);
      console.log(`[BattleState][AV]   敌人名称=${enemy?.name || '-'} 血量=${enemy?.hp}/${enemy?.maxHp} 韧性=${enemy?.toughness}/${enemy?.maxToughness} isBroken=${enemy?.isBroken}`);
      this.currentActor = { id: next.id, type: UnitType.ENEMY };
      this._preActionEnemy(this.currentActor);
    } else {
      const tank = next.type === UnitType.MAIN_TANK ? this.mainTank : this.supportTank;
      console.log(`[BattleState][AV]   坦克=${tank?.name || '-'}(${next.type}) HP=${tank?.hp}/${tank?.maxHp} atk=${tank?.atk} breakPower=${tank?.breakPower} dotPower=${tank?.dotPower}`);
      this.currentActor = { id: next.id, type: next.type };
      this._preActionPlayer(this.currentActor);
    }
  }

  _isUnitAlive(unit) {
    if (unit.type === UnitType.ENEMY) {
      const enemy = this.enemies.find(e => e.uid === unit.id);
      return !!(enemy && enemy.alive);
    }
    if (unit.type === UnitType.MAIN_TANK) return !!(this.mainTank && this.mainTank.alive);
    if (unit.type === UnitType.SUPPORT_TANK) return !!(this.supportTank && this.supportTank.alive);
    return false;
  }

  /**
   * 返回行动序列（供渲染器行动序列条使用）。
   * 基于 AV 系统 peekQueue 模拟，反映真实行动顺序。
   * @param {number} count 预测长度
   * @returns {Array<{id, type, spd, userData}>} 单位列表
   */
  _peekFixedTurnOrder(count = 6) {
    if (!this.av) return [];
    const queue = this.av.peekQueue(count);
    return queue.map(u => {
      let name = u.id;
      let spd = u.spd;
      if (u.type === UnitType.MAIN_TANK) {
        name = (this.mainTank && this.mainTank.name) || '主战';
        spd = (this.mainTank && this.mainTank.spd) || u.spd;
      } else if (u.type === UnitType.SUPPORT_TANK) {
        name = (this.supportTank && this.supportTank.name) || '辅助';
        spd = (this.supportTank && this.supportTank.spd) || u.spd;
      } else if (u.type === UnitType.ENEMY) {
        const enemy = this.enemies.find(e => e.uid === u.id);
        name = (enemy && enemy.name) || '-';
        spd = (enemy && enemy.baseStats && enemy.baseStats.spd) || u.spd;
      }
      return { id: u.id, type: u.type, spd, userData: { name } };
    });
  }

  _preActionPlayer(unit) {
    // HP 自然回复（分别回复两个坦克）
    if (this.playerStats.hpRegenPerTurn > 0) {
      for (const t of [this.mainTank, this.supportTank]) {
        if (!t || !t.alive) continue;
        const heal = Math.floor(t.maxHp * this.playerStats.hpRegenPerTurn);
        const actualHeal = Math.min(heal, t.maxHp - t.hp);
        t.hp += actualHeal;
        if (heal > 0) this._addFloatingText(`+${heal}`, '#4caf50', 'player');
      }
      this.battleHp = this.mainTank.hp + this.supportTank.hp;
    }
    // 护盾衰减
    const bal = getBalance();
    if (this.shield > 0) {
      this.shield = Math.max(0, this.shield - this.shield * bal.shieldDecayPerAction);
    }

    // 检查 Break（玩家不会被 Break，但保留接口）
    // 玩家行动：等待输入
    this.phase = Phase.WAITING_INPUT;
    this.phaseTimer = 0;
    this.thinkTimer = 0;
    this.selectedSkill = null;
  }

  _preActionEnemy(unit) {
    const enemy = this.enemies.find(e => e.uid === unit.id);
    if (!enemy || !enemy.alive) {
      this._finishAction();
      return;
    }
    console.log(`[BattleState][Enemy] 敌人行动：${enemy.name} HP=${enemy.hp}/${enemy.maxHp} 韧性=${enemy.toughness}/${enemy.maxToughness} isBroken=${enemy.isBroken} stunTurns=${enemy.stunTurns || 0}`);

    // DoT 结算
    if (enemy.dotStacks && enemy.dotStacks.length > 0) {
      let totalStacks = 0;
      for (const s of enemy.dotStacks) totalStacks += (s.count || 0);
      const source = this._getDotSource();
      console.log(`[BattleState][DoT-settle] 敌人行动前DoT结算：${enemy.name} 总层数=${totalStacks} dotPower=${source.dotPower} atk=${source.atk}`);
      const dotResult = calcDotDamage(enemy, source);
      console.log(`[BattleState][DoT-settle]   DoT伤害=${dotResult.damage} 击杀=${dotResult.killedByDot} 剩余层数=${dotResult.remainingStacks} decay=${dotResult.decayedStacks}`);
      if (dotResult.damage > 0) {
        const dmgResult = applyDamage({ currentHp: enemy.hp, shield: 0 }, dotResult.damage);
        const prevHp = enemy.hp;
        enemy.hp += dmgResult.hpDelta;
        this.totalDamageDealt += dotResult.damage;
        console.log(`[BattleState][DoT-settle]   HP ${prevHp}→${enemy.hp} (扣除${dotResult.damage})`);
        this._addFloatingText(`${dotResult.damage}`, '#9b59b6', 'enemy', enemy.uid);
        if (dotResult.killedByDot) {
          console.log(`[BattleState][DoT-settle]   💀 DoT 击杀 ${enemy.name}！`);
          // 规范化：hp 置 0
          enemy.hp = 0;
          // Boss 管血切换检查（DoT 击杀也需检查，避免跳过管血）
          if (enemy.isBoss && this.bossPhaseIndex < this.bossPhaseCount - 1) {
            console.log(`[BattleState][DoT-settle]   Boss 管血切换：phaseIndex=${this.bossPhaseIndex}/${this.bossPhaseCount-1}`);
            this.phase = Phase.BOSS_PHASE_BREAK;
            this.phaseTimer = 0;
            this._applyBossPhaseGifts();
            return;
          }
          // 毒爆（Boss 最后一管血或普通敌人）
          this._handleDotKill(enemy, source);
          // 如果 _handleDotKill 内部触发了 phase 切换（如毒爆连杀Boss切管/清场胜利），直接返回
          if (this.phase === Phase.BOSS_PHASE_BREAK || this.phase === Phase.VICTORY || this.phase === Phase.GAME_OVER) return;
          enemy.alive = false;
          enemy.hp = 0;
          this.av.setAlive(enemy.uid, false);
          // ★修复：DoT击杀也调用 _handleKill，获得 +15 能量、击杀回血 buff（与技能/反击/反伤击杀体验一致）
          this._handleKill(enemy, this.mainTank);
          return;
        }
      }
    }

    // 敌人回血：禁用（用户要求敌人不能回血）
    // 保留接口位以便未来需要时启用
    // if (enemy.baseStats.hpRegenPerTurn > 0 && enemy.alive) { ... }

    // Break 检查
    if (enemy.stunTurns > 0) {
      console.log(`[BattleState][Enemy] ${enemy.name} 被破韧眩晕！剩余stunTurns=${enemy.stunTurns}→${enemy.stunTurns - 1}，跳过行动`);
      enemy.stunTurns -= 1;
      this._addFloatingText('STUN', '#f39c12', 'enemy', enemy.uid);
      this._finishAction();
      return;
    }

    // 眩晕结束后：敌人恢复韧性，重置 isBroken（星穹铁道模式：破韧仅持续1回合敌人行动前）
    // 当 isBroken=true 且 stunTurns=0 时，说明刚结束眩晕，准备开始行动 → 恢复韧条
    if (enemy.isBroken) {
      const prevTough = enemy.toughness;
      enemy.toughness = enemy.maxToughness;
      enemy.isBroken = false;
      console.log(`[BattleState][Toughness-Recover] ${enemy.name} 眩晕结束行动前恢复韧性：toughness ${prevTough}→${enemy.toughness}/${enemy.maxToughness} isBroken=true→false`);
      this._addFloatingText('韧条恢复', '#4dd0e1', 'enemy', enemy.uid);
    }

    // 敌人行动
    console.log(`[BattleState][Enemy] ${enemy.name} 进入思考阶段 韧性=${enemy.toughness}/${enemy.maxToughness} isBroken=${enemy.isBroken}`);
    this.phase = Phase.ENEMY_THINKING;
    this.phaseTimer = 0;
  }

  _getDotSource() {
    // DoT 伤害来自主战坦克的属性
    const source = {
      atk: this.mainTank.atk,
      dotPower: this.mainTank.dotPower,
      dotDecayPerAction: getBalance().dotDecayPerAction,
      dotTransferRatio: this.mainTank.dotTransferRatio || 24,
      planeDetonateMul: this.mainTank.planeDetonateMul || 1,
    };
    return source;
  }

  _handleDotKill(enemy, source) {
    console.log(`[BattleState][DoT-Kill] 💀 DoT击杀毒爆触发：击杀敌人=${enemy.name}`);
    const transfer = calcDotTransfer(enemy, source);
    console.log(`[BattleState][DoT-Kill]   毒爆结果：remainingStacks=${transfer.remainingStacks} × dotPower=${source.dotPower} × transferRatio=${source.dotTransferRatio} × planeDetonateMul=${source.planeDetonateMul} = transferDamage=${transfer.transferDamage}`);
    // 找下一个存活的敌人
    const next = this.enemies.find(e => e.alive && e.uid !== enemy.uid);
    if (next) {
      // ① 毒爆伤害：直接扣下一个敌人HP
      if (transfer.transferDamage > 0) {
        const prevHp = next.hp;
        next.hp = Math.max(0, next.hp - transfer.transferDamage);
        this.totalDamageDealt += transfer.transferDamage;
        console.log(`[BattleState][DoT-Kill]   ①毒爆直接伤害 → ${next.name} HP ${prevHp}→${next.hp} (扣${transfer.transferDamage})`);
        this._addFloatingText(`毒爆${transfer.transferDamage}`, '#b0ff7a', 'enemy', next.uid);
        // 毒爆伤害击杀检查
        if (next.hp <= 0) {
          if (next.isBoss && this.bossPhaseIndex < this.bossPhaseCount - 1) {
            console.log(`[BattleState][DoT-Kill]   Boss 管血切换（毒爆伤害击杀）：phaseIndex=${this.bossPhaseIndex}/${this.bossPhaseCount-1}`);
            this.phase = Phase.BOSS_PHASE_BREAK;
            this.phaseTimer = 0;
            this._applyBossPhaseGifts();
            return;
          }
          next.alive = false;
          next.hp = 0;
          this.av.setAlive(next.uid, false);
          this._handleKill(next, this.mainTank);
          if (this.phase === Phase.VICTORY || this.phase === Phase.GAME_OVER) return;
        }
      }
      // ② 毒层转移：将剩余层数的 50% 转移给下一个敌人（clamp 到 dotStackCap）
      if (transfer.remainingStacks > 0) {
        const transferStacksRaw = Math.floor(transfer.remainingStacks * 0.5);
        const dotCap = this.playerStats.dotStackCap || 200;
        const nextCurTotal = (next.dotStacks || []).reduce((s, x) => s + (x.count || 0), 0);
        const transferStacks = Math.max(0, Math.min(transferStacksRaw, dotCap - nextCurTotal));
        if (transferStacks > 0) {
          next.dotStacks = next.dotStacks || [];
          let stack = next.dotStacks.find(s => s.school === 'dot_transfer');
          if (!stack) {
            stack = { school: 'dot_transfer', count: 0 };
            next.dotStacks.push(stack);
          }
          const prevCnt = stack.count;
          stack.count = Math.min(stack.count + transferStacks, dotCap);
          console.log(`[BattleState][DoT-Kill]   ②毒层转移 → ${next.name} 转移层数=${transferStacks}(${transferStacksRaw}×50%) dotTrans_stack ${prevCnt}→${stack.count} (上限=${dotCap})`);
        } else {
          console.log(`[BattleState][DoT-Kill]   ②毒层转移跳过：transferStacksRaw=${transferStacksRaw} 但目标已有${nextCurTotal}层，上限${dotCap}`);
        }
      }
      this._addEffect('dot_transfer', { from: enemy.uid, to: next.uid });
    } else {
      console.log(`[BattleState][DoT-Kill]   无下一个存活敌人，毒爆结束`);
    }
  }

  _enemyAct() {
    const enemy = this.enemies.find(e => e.uid === this.currentActor.id);
    if (!enemy || !enemy.alive) {
      this._finishAction();
      return;
    }

    // 选择技能
    let action;
    if (enemy.chargePending) {
      // 上回合蓄力，本回合释放
      action = enemy.actions.find(a => a.charge === true) || enemy.actions[0];
      enemy.chargePending = false;
    } else {
      const actions = this._getCurrentBossActions(enemy);
      // 简单轮询
      action = actions[enemy.currentActionIndex % actions.length];
      enemy.currentActionIndex += 1;
      if (action.charge) {
        enemy.chargePending = true;
        this._addFloatingText('蓄力!', '#e74c3c', 'enemy', enemy.uid);
        this._finishAction();
        return;
      }
    }

    this._executeEnemyAction(enemy, action);
  }

  _getCurrentBossActions(enemy) {
    if (!enemy.isBoss) return enemy.actions;
    // Boss 多管血技能组
    if (this.bossPhaseIndex === 0) return enemy.actions;
    if (this.bossPhaseIndex === 1) return enemy.actionsPhase2 || enemy.actions;
    if (this.bossPhaseIndex === 2) return enemy.actionsPhase3 || enemy.actionsPhase2 || enemy.actions;
    return enemy.actions;
  }

  _executeEnemyAction(enemy, action) {
    if (action.type === 'buff') {
      // 给自己上 buff
      if (action._statusApply) {
        enemy.statuses.push({ ...action._statusApply, turnsLeft: action._statusApply.turns });
      }
      this._addFloatingText(action.name, '#f1c40f', 'enemy', enemy.uid);
      this._startAnimation('enemy_buff', { enemy, action, duration: 600 });
    } else if (action.type === 'attack' || action.type === 'charge') {
      let damage = Math.round(enemy.baseStats.atk * action.damage);

      // 肉鸽减伤buff：百分比减伤 + 固定减伤
      const ps = this.playerStats;
      if (ps.damageReduction > 0) {
        damage = Math.max(0, Math.round(damage * (1 - ps.damageReduction)));
      }
      if (ps.damageFlatReduce > 0) {
        damage = Math.max(0, damage - ps.damageFlatReduce);
      }

      // 优先攻击辅助坦克（若辅助存活），否则打主坦
      const targetTank = (this.supportTank && this.supportTank.alive) ? this.supportTank : this.mainTank;

      // 先扣共用护盾，再扣目标坦克独立血量
      let remainingDamage = damage;
      if (this.shield > 0) {
        const absorbed = Math.min(this.shield, remainingDamage);
        this.shield -= absorbed;
        remainingDamage -= absorbed;
      }
      targetTank.hp = Math.max(0, targetTank.hp - remainingDamage);

      // 同步总血量（兼容旧逻辑）
      this.battleHp = this.mainTank.hp + this.supportTank.hp;

      // 实际伤害飘字
      const showDmg = remainingDamage > 0 ? remainingDamage : damage;
      this._addFloatingText(`-${showDmg}`, '#e74c3c', 'player');
      // 敌人攻击主音效：按级别区分
      const kind = enemy.isBoss ? 'boss' : (enemy.type === 'elite' ? 'elite' : 'normal');
      SoundManager.enemy_attack(kind);
      // 玩家受击音效
      SoundManager.hit(showDmg);
      // 蓄力前摇警告
      if (action.type === 'charge') SoundManager.boss_warn();
      this._startAnimation('enemy_attack', { enemy, action, damage: showDmg, duration: 800, targetSlot: targetTank.slot });

      // 受击加SP
      if (ps.spOnHit > 0 && damage > 0) {
        const spCfg = getSkillPoint();
        this.sp = clampSp(this.sp + ps.spOnHit);
        this._addFloatingText(`+${ps.spOnHit}SP`, '#f1c40f', 'player');
      }

      // 反击（受击时按概率反击敌人）
      if (damage > 0 && ps.counterChance > 0 && Math.random() < ps.counterChance) {
        const counterDmg = Math.max(1, Math.round(damage * (ps.counterRatio || 0.5)));
        enemy.hp = Math.max(0, enemy.hp - counterDmg);
        this.totalDamageDealt += counterDmg;
        this._addFloatingText(`反击 ${counterDmg}!`, '#f39c12', 'enemy', enemy.uid);
        SoundManager.hit(counterDmg);
        // 反击击杀检查
        if (enemy.hp <= 0) {
          // Boss 管血切换：还有剩余管血时不标记死亡
          if (enemy.isBoss && this.bossPhaseIndex < this.bossPhaseCount - 1) {
            this.phase = Phase.BOSS_PHASE_BREAK;
            this.phaseTimer = 0;
            this._applyBossPhaseGifts();
            return;
          }
          enemy.alive = false;
          enemy.hp = 0; // 规范化：hp 置 0
          this.av.setAlive(enemy.uid, false);
          this._handleKill(enemy, targetTank);
          // 反击直接清场时 _endBattle 已把 phase 切到 VICTORY，避免被后续覆盖
          if (this.phase === Phase.VICTORY || this.phase === Phase.GAME_OVER) {
            return;
          }
        }
      }

      // 反伤（thorns）
      if (damage > 0 && ps.thornsRatio > 0) {
        const thornsDmg = Math.max(1, Math.round(damage * ps.thornsRatio));
        enemy.hp = Math.max(0, enemy.hp - thornsDmg);
        this.totalDamageDealt += thornsDmg;
        this._addFloatingText(`反伤 ${thornsDmg}`, '#9b59b6', 'enemy', enemy.uid);
        if (enemy.hp <= 0) {
          // Boss 管血切换：还有剩余管血时不标记死亡
          if (enemy.isBoss && this.bossPhaseIndex < this.bossPhaseCount - 1) {
            this.phase = Phase.BOSS_PHASE_BREAK;
            this.phaseTimer = 0;
            this._applyBossPhaseGifts();
            return;
          }
          enemy.alive = false;
          enemy.hp = 0; // 规范化：hp 置 0
          this.av.setAlive(enemy.uid, false);
          this._handleKill(enemy, targetTank);
          if (this.phase === Phase.VICTORY || this.phase === Phase.GAME_OVER) {
            return;
          }
        }
      }

      // 检查目标坦克死亡（先检查复活 buff）
      if (targetTank.hp <= 0 && targetTank.alive) {
        // 复活 buff：消耗一次复活机会
        if (ps.reviveCharges > 0) {
          ps.reviveCharges -= 1;
          const healAmt = Math.floor(targetTank.maxHp * (ps.reviveHpRatio || 0.3));
          targetTank.hp = healAmt;
          this._addFloatingText(`复活 +${healAmt}!`, '#27ae60', 'player');
          SoundManager.heal();
        } else {
          targetTank.alive = false;
          this.av.setAlive(targetTank.slot, false);
          // 主坦死 = 败北
          if (targetTank === this.mainTank) {
            this._endBattle('defeat');
            return;
          }
        }
      }
      // 两坦都死 = 败北
      if (this.mainTank.hp <= 0 && this.supportTank.hp <= 0) {
        this._endBattle('defeat');
        return;
      }
    }
    // 反击/反伤/死亡处理中若触发 Boss 管血切换、波次切换、胜负结算，phase 已切走，不再覆盖
    if (this.phase !== Phase.VICTORY && this.phase !== Phase.DEFEAT && this.phase !== Phase.TIMEOUT
        && this.phase !== Phase.GAME_OVER && this.phase !== Phase.BOSS_PHASE_BREAK
        && this.phase !== Phase.WAVE_TRANSITION) {
      this.phase = Phase.ACTION_PLAYING;
    }
  }

  /**
   * 通用削韧+破韧处理函数。技能削韧（直伤/击破/DoT普攻&战技）、DoT 毒爆削韧统一调用。
   * 处理：扣韧性 → 若韧性≤0触发破韧（破韧额外伤害/isBroken/stunTurns/AV delay/break特效/全队回能）
   *
   * @param {Object} enemy 目标敌人
   * @param {number} toughReduce 已计算好的削韧值（外部调用 calcBreakDamage 或毒爆公式计算）
   * @param {string} sourceSchool 攻击者流派（用于破韧额外伤害 weakFactor）
   * @param {Object} opts { totalDamageRef?: {value:number}, onBreakTriggered?: ()=>void }
   *   totalDamageRef：用于把破韧奖励伤害加到 _applySkillEffect 的 totalDamage 累加器上
   *   onBreakTriggered：当触发破韧时回调（用于设置 anyBreak=true，同步演出）
   * @returns {{ triggered: boolean, toughReduce: number, finalTough: number }}
   */
  _applyToughReduce(enemy, toughReduce, sourceSchool, opts = {}) {
    if (!enemy || !enemy.alive) return { triggered: false, toughReduce: 0, finalTough: 0 };
    if (enemy.isBroken) {
      console.log(`[BattleState][Tough] 跳过削韧：${enemy.name || enemy.uid} 已破韧(isBroken=true)`);
      return { triggered: false, toughReduce: 0, finalTough: 0 };
    }
    toughReduce = Math.max(0, Math.round(toughReduce));
    if (toughReduce <= 0) return { triggered: false, toughReduce: 0, finalTough: enemy.toughness };
    const ps = this.playerStats;
    const prevTough = enemy.toughness;
    enemy.toughness = Math.max(0, enemy.toughness - toughReduce);
    console.log(`[BattleState][Tough] 削韧 ${enemy.name || enemy.uid}：toughReduce=${toughReduce} 韧性 ${prevTough}→${enemy.toughness}（sourceSchool=${sourceSchool}）`);
    if (enemy.toughness > 0) {
      // 韧性尚未归零，未破韧
      return { triggered: true, toughReduce, finalTough: enemy.toughness };
    }
    // ===== 破韧触发（韧性≤0 且 尚未isBroken） =====
    const breakBonus = (ps && typeof ps.toughnessBreakBonus === 'number') ? ps.toughnessBreakBonus : 1.0;
    // v8.6：击破伤害也吃爆伤加成——从 opts 取 source/rng 传入暴击判定
    const breakSource = opts.source || null;
    const breakRng = opts.rng || this.rng || null;
    const breakDmgResult = calcBreakBonusDamage(enemy.maxToughness || prevTough, enemy, sourceSchool, breakBonus, breakSource, breakRng);
    const breakDmg = breakDmgResult.damage;
    const breakCrit = breakDmgResult.crit;
    console.log(`[BattleState][Tough] ⚡ 破韧触发！maxToughness=${enemy.maxToughness} breakDef=${enemy.breakDef || 1.5} playerBonus=${breakBonus} breakBonusDamage=${breakDmg}${breakCrit ? ' (暴击!)' : ''}`);
    enemy.hp -= breakDmg;
    this.totalDamageDealt += breakDmg;
    if (opts.totalDamageRef && typeof opts.totalDamageRef === 'object') {
      opts.totalDamageRef.value = (opts.totalDamageRef.value || 0) + breakDmg;
    }
    // v8.6：破韧伤害暴击特效（金色飘字 + 震动 + 暴击音效）
    if (breakDmg > 0) {
      this._addFloatingText(`破韧${breakDmg}${breakCrit ? '!' : ''}`, breakCrit ? '#ffd700' : '#00ffff', 'enemy', enemy.uid);
      if (breakCrit) {
        this._addEffect('crit_shake', { amplitude: Math.max(8, breakDmg / 20) });
        SoundManager.crit();
      }
    }
    enemy.isBroken = true;
    enemy.stunTurns = 1 + (ps.extendStunTurns || 0);
    // AV delay：破韧延后敌人行动 50% turn AV
    if (this.av) {
      const enemySpd = (enemy.baseStats && enemy.baseStats.spd) || 100;
      const delayAmt = this.av.AV_BASE / enemySpd * 0.5;
      this.av.delay(enemy.uid, delayAmt);
      console.log(`[BattleState][Tough][AV-delay] 破韧延后敌人行动：enemySpd=${enemySpd} delayAmt=${delayAmt.toFixed(1)} (≈50% turn AV) uid=${enemy.uid}`);
    }
    this._addEffect('break_flash', { duration: 300 });
    this._addFloatingText('BREAK!', '#00ffff', 'enemy', enemy.uid);
    SoundManager.break_fx();
    // Break 全队 +20 能量 + 击破额外回能量 buff
    const energyCfg = getEnergy();
    const breakEnergyBonus = ps.extraEnergyOnBreak || 0;
    if (this.mainTank) this.mainTank.energy = clampEnergy(this.mainTank.energy + energyCfg.onBreakGain + breakEnergyBonus);
    if (this.supportTank) this.supportTank.energy = clampEnergy(this.supportTank.energy + energyCfg.onBreakGain + breakEnergyBonus);
    console.log(`[BattleState][Tough] 能量：主坦=${this.mainTank?.energy}/${this.mainTank?.energyMax} 辅坦=${this.supportTank?.energy}/${this.supportTank?.energyMax} (onBreakGain=${energyCfg.onBreakGain} + extra=${breakEnergyBonus})`);
    if (typeof opts.onBreakTriggered === 'function') opts.onBreakTriggered();
    return { triggered: true, toughReduce, finalTough: 0 };
  }

  /**
   * 击杀敌人通用处理（吸血、击杀回血、击杀加能量、击杀检查）
   * 在 _applySkillEffect 与反击/反伤击杀时统一调用。
   */
  _handleKill(enemy, attackerTank) {
    const ps = this.playerStats;
    const tank = attackerTank || this.mainTank;
    // 击杀 +15 能量（双坦都加）
    const energyCfg = getEnergy();
    if (this.mainTank) this.mainTank.energy = clampEnergy(this.mainTank.energy + energyCfg.onKillGain);
    if (this.supportTank) this.supportTank.energy = clampEnergy(this.supportTank.energy + energyCfg.onKillGain);
    SoundManager.kill();
    // 击杀回血 buff
    if (ps.healOnKill > 0) {
      const healed = [this.mainTank, this.supportTank].filter(t => t && t.alive);
      const perTank = Math.floor(ps.healOnKill / Math.max(1, healed.length));
      for (const t of healed) {
        const amt = Math.min(perTank, t.maxHp - t.hp);
        t.hp += amt;
        if (amt > 0) this._addFloatingText(`+${amt}`, '#4caf50', 'player');
      }
      this.battleHp = this.mainTank.hp + this.supportTank.hp;
    }
    // 击杀后检查战斗结束
    this._checkBattleEnd();
  }

  /**
   * 吸血：攻击者回血（仅攻击者本人）
   * 优先回攻击者血量，溢出可平摊给另一坦克。
   */
  _applyLifesteal(attackerTank, healAmt) {
    if (!attackerTank || !attackerTank.alive || healAmt <= 0) return;
    const ps = this.playerStats;
    if (ps.disableHeal) return;
    let remaining = healAmt;
    // 先回攻击者
    const heal1 = Math.min(remaining, attackerTank.maxHp - attackerTank.hp);
    attackerTank.hp += heal1;
    remaining -= heal1;
    // 溢出给另一个坦克
    if (remaining > 0) {
      const other = attackerTank === this.mainTank ? this.supportTank : this.mainTank;
      if (other && other.alive) {
        const heal2 = Math.min(remaining, other.maxHp - other.hp);
        other.hp += heal2;
        remaining -= heal2;
      }
    }
    // 再溢出转护盾
    if (remaining > 0 && ps.healOverflowToShield) {
      this.shield += Math.min(remaining, ps.shieldMax - this.shield);
    }
    this.battleHp = this.mainTank.hp + this.supportTank.hp;
    this._addFloatingText(`+${healAmt}`, '#9b59b6', 'player');
  }

  // ============ 玩家行动（手动 / 自动）============

  /**
   * 玩家选择技能 + 目标。
   * @param {string} tankSlot - 'main' | 'support'
   * @param {string} skillType - 'basic' | 'skill' | 'ultimate'
   * @param {string} targetId - 敌人 uid（普攻/战技/终结技单体）；'all' 表示全体
   */
  playerChooseAction(tankSlot, skillType, targetId) {
    if (this.phase !== Phase.WAITING_INPUT) return;
    if (this.currentActor.type !== (tankSlot === 'main' ? UnitType.MAIN_TANK : UnitType.SUPPORT_TANK)) return;

    // 玩家手动操作：关闭自动战斗（除非只点终结技）
    if (this.autoBattle && skillType !== 'ultimate') {
      this.autoBattle = false;
    }

    this._executePlayerAction(tankSlot, skillType, targetId);
  }

  _executePlayerAction(tankSlot, skillType, targetId) {
    // ★防御性阶段保护：非玩家可行动阶段直接拦截，防止误触发
    const blockedPhases = [Phase.WAVE_TRANSITION, Phase.BOSS_PHASE_BREAK, Phase.VICTORY, Phase.DEFEAT, Phase.TIMEOUT, Phase.GAME_OVER, Phase.INTRO];
    if (blockedPhases.includes(this.phase)) {
      console.warn(`[BattleState][Phase-Guard] _executePlayerAction 被阶段拦截：phase=${this.phase}，不执行`);
      return;
    }
    const tank = tankSlot === 'main' ? this.mainTank : this.supportTank;
    if (!tank || !tank.alive) {
      console.warn(`[BattleState][Phase-Guard] _executePlayerAction 坦克已死：slot=${tankSlot}，不执行`);
      return;
    }
    const skill = tank[skillType];
    if (!skill) {
      console.warn(`[BattleState][Phase-Guard] _executePlayerAction 技能不存在：skillType=${skillType}，不执行`);
      return;
    }

    // 终结技：插入队列，AV 不变
    if (skillType === 'ultimate') {
      if (tank.energy < tank.energyMax) return; // 能量不足
      this.ultimateQueue.push({ tank, skill, targetId });
      // 不改变 phase，等待 update 处理
      return;
    }

    // SP 检查（战技减耗 buff）
    const spCfg = getSkillPoint();
    const spCostReduce = Math.max(0, this.playerStats.spCostReduce || 0);
    if (skillType === 'skill') {
      const actualCost = Math.max(0, spCfg.skillCost - spCostReduce);
      if (this.sp < actualCost) return;
      this.sp = clampSp(this.sp - actualCost);
      this.sp = clampSp(this.sp);
    } else if (skillType === 'basic') {
      this.sp += spCfg.basicGain;
      this.sp = clampSp(this.sp);
    }

    // 能量获得
    const energyCfg = getEnergy();
    tank.energy = clampEnergy(tank.energy + (skillType === 'basic' ? energyCfg.basicGain : energyCfg.skillGain));

    // 执行技能
    this._applySkillEffect(tank, skill, targetId);
    // 若 _applySkillEffect 已触发胜利/失败/Boss 管血切换/波次切换，phase 已切走，不再覆盖
    if (this.phase !== Phase.VICTORY && this.phase !== Phase.DEFEAT && this.phase !== Phase.TIMEOUT
        && this.phase !== Phase.GAME_OVER && this.phase !== Phase.BOSS_PHASE_BREAK
        && this.phase !== Phase.WAVE_TRANSITION) {
      this.phase = Phase.ACTION_PLAYING;
    }
  }

  _applySkillEffect(tank, skill, targetId) {
    const targets = targetId === 'all'
      ? this.enemies.filter(e => e.alive)
      : this.enemies.filter(e => e.uid === targetId && e.alive);

    if (targets.length === 0) {
      this._finishAction();
      return;
    }

    let totalDamage = 0;
    let anyBreak = false;
    let anyKill = false;
    const ps = this.playerStats;

    for (const target of targets) {
      console.log(`[BattleState][Skill] === 目标=${target.name || target.uid} (uid=${target.uid}) ===`);
      console.log(`[BattleState][Skill] 目标状态：HP=${target.hp}/${target.maxHp} 韧性=${target.toughness}/${target.maxToughness} isBroken=${target.isBroken} weakness=${target.weakness?.join(',')} resist=${target.resist?.join(',')}`);
      console.log(`[BattleState][Skill] 攻击者=${tank.name || tank.id} school=${tank.school} skill=${skill.name || skill.type} damageMul=${skill.damageMul} breakMul=${skill.breakMul} breakDmgMul=${skill.breakDmgMul || 0} dotStackAdd=${skill.dotStackAdd || 0}`);
      console.log(`[BattleState][Skill] 攻击者数值：atk=${tank.atk} breakPower=${tank.breakPower} critRate=${(tank.critRate*100).toFixed(0)}% critDmg=${tank.critDmg} damageMul=${tank.damageMul}`);

      // 1. 击破削韧（先计算，决定是否破韧，影响后续伤害类型选择）
      // v8.3 韧性重构：统一走 _applyToughReduce（扣韧性/破韧奖励伤害/isBroken/stunTurns/AV delay/特效/全队回能）
      if (skill.breakMul > 0) {
        const breakResult = calcBreakDamage(tank, target, skill, this.rng);
        console.log(`[BattleState][Break] calcBreakDamage：breakPower=${tank.breakPower} × breakMul=${skill.breakMul} → toughReduce=${breakResult.toughReduce} weakFactor=${breakResult.weakFactor} willBreak=${breakResult.willBreak}（削韧前韧性=${target.toughness}）`);
        const totalDamageRef = { value: 0 };
        this._applyToughReduce(target, breakResult.toughReduce, tank.school, {
          totalDamageRef,
          onBreakTriggered: () => { anyBreak = true; },
          // v8.6：传入 source/rng，让破韧奖励伤害也能暴击吃爆伤
          source: tank,
          rng: this.rng,
        });
        // _applyToughReduce 内部已把破韧奖励伤害加到 this.totalDamageDealt，此处同步加到函数内累加 totalDamage
        if (totalDamageRef.value > 0) totalDamage += totalDamageRef.value;
      }

      // 2. 伤害类型选择：
      //    - 击破坦克 (school=break) + 敌人已破韧 + 技能有 breakDmgMul → 击破伤害
      //    - 其他情况（直伤坦克/DoT坦克/击破坦克未破韧时） → 直伤
      //    直伤坦克击破敌人后仍走直伤（不造成击破伤害），但破韧 AV delay 已在上方生效
      const useBreakAttack = tank.school === 'break'
        && target.isBroken
        && (skill.breakDmgMul || 0) > 0;
      console.log(`[BattleState][Damage] 伤害类型判定：school=${tank.school} isBroken=${target.isBroken} breakDmgMul=${skill.breakDmgMul || 0} → useBreakAttack=${useBreakAttack}`);

      if (useBreakAttack) {
        // 击破伤害：基于 breakPower × breakDmgMul（流萤模式：已破韧 → 正常伤害）
        // v8.6：传入 this.rng，让击破伤害也吃爆伤加成（暴击 × critDmg）
        const breakAtkResult = calcBreakAttackDamage(tank, target, skill, this.rng);
        let finalBreakDmg = breakAtkResult.damage;
        const breakAtkCrit = breakAtkResult.crit;
        // v8.5 流萤击破坦克出伤逻辑：防御性判断（理论上 useBreakAttack 已保证 isBroken=true）
        // 若敌人有韧条且未破韧，击破坦克击破伤害仍受 0.001 限制（防止逻辑漏洞）
        if (tank.school === 'break' && (target.maxToughness || 0) > 0 && !target.isBroken && (target.toughness || 0) > 0) {
          finalBreakDmg = Math.max(0, Math.round(finalBreakDmg * 0.001));
          console.log(`[BattleState][Firefly] ⚠️ 击破坦克+韧条未空，击破伤害×0.001：${breakAtkResult.damage}→${finalBreakDmg}`);
        }
        console.log(`[BattleState][Damage] 击破伤害结果：breakPower=${tank.breakPower}×breakDmgMul=${skill.breakDmgMul} × atkBonus(1+${tank.atk}×5%) × damageMul=${tank.damageMul} × brokenBonus=1.5${breakAtkCrit ? ` × critDmg(${tank.critDmg})` : ''} → damage=${finalBreakDmg}${finalBreakDmg !== breakAtkResult.damage ? ' (流萤限制后)' : ''}${breakAtkCrit ? ' (暴击!)' : ''}`);
        target.hp -= finalBreakDmg;
        totalDamage += finalBreakDmg;
        this.totalDamageDealt += finalBreakDmg;
        // v8.6：击破伤害暴击特效（金色飘字加! + 震动 + 暴击音效）
        this._addFloatingText(`击破${finalBreakDmg}${breakAtkCrit ? '!' : ''}`, breakAtkCrit ? '#ffd700' : '#00ffff', 'enemy', target.uid);
        SoundManager.break_fx();
        if (breakAtkCrit) {
          this._addEffect('crit_shake', { amplitude: Math.max(8, finalBreakDmg / 20) });
          SoundManager.crit();
          // 暴击回能 buff（与直伤暴击保持一致）
          if (ps.energyOnCrit > 0) {
            tank.energy = clampEnergy(tank.energy + ps.energyOnCrit);
            console.log(`[BattleState][Damage] 击破暴击回能：energyOnCrit=${ps.energyOnCrit} → 当前能量=${tank.energy}`);
          }
        }
        // 击破伤害也享受暴击吸血 buff（不走暴击判定）
        if (ps.lifestealRatio > 0 && finalBreakDmg > 0) {
          const lifeAmt = Math.round(finalBreakDmg * ps.lifestealRatio);
          console.log(`[BattleState][Damage] 击破伤害吸血：lifestealRatio=${ps.lifestealRatio} → 回${lifeAmt}HP`);
          this._applyLifesteal(tank, lifeAmt);
        }
      } else if (skill.damageMul > 0) {
        // 直伤
        const dmgResult = calcDirectDamage(tank, target, skill, this.rng);
        let finalDirectDmg = dmgResult.damage;
        // v8.5 流萤击破坦克出伤逻辑：韧条未空时仅造成 0.001 伤害 → 必须先削韧破韧才能打出原本伤害
        // 仅限制击破坦克（school=break）；直伤/DoT坦克正常出伤
        const enemyHasToughness = (target.maxToughness || 0) > 0 && (target.toughness || 0) > 0 && !target.isBroken;
        if (tank.school === 'break' && enemyHasToughness) {
          finalDirectDmg = Math.max(0, Math.round(finalDirectDmg * 0.001));
          console.log(`[BattleState][Firefly] 🦋 击破坦克+韧条未空(tough=${target.toughness}/${target.maxToughness} isBroken=false)，直伤×0.001：${dmgResult.damage}→${finalDirectDmg}（请先削韧破韧！）`);
        }
        console.log(`[BattleState][Damage] 直伤结果：atk=${tank.atk}×damageMul=${skill.damageMul} × crit=${dmgResult.crit}(Dmg=${tank.critDmg}) × tankDamageMul=${tank.damageMul} × weakFactor=${dmgResult.weakFactor} → damage=${finalDirectDmg}${finalDirectDmg !== dmgResult.damage ? ' (流萤限制后)' : ''}`);
        target.hp -= finalDirectDmg;
        totalDamage += finalDirectDmg;
        this.totalDamageDealt += finalDirectDmg;
        const color = dmgResult.crit ? '#ffd700' : '#ffffff';
        this._addFloatingText(`${finalDirectDmg}${dmgResult.crit ? '!' : ''}${finalDirectDmg !== dmgResult.damage ? ' 🦋' : ''}`, color, 'enemy', target.uid);
        if (dmgResult.crit) {
          this._addEffect('crit_shake', { amplitude: finalDirectDmg / 20 });
          SoundManager.crit();
          // 暴击加能量 buff
          if (ps.energyOnCrit > 0) {
            tank.energy = clampEnergy(tank.energy + ps.energyOnCrit);
            console.log(`[BattleState][Damage] 暴击回能：energyOnCrit=${ps.energyOnCrit} → 当前能量=${tank.energy}`);
          }
          // 暴击吸血 buff（按最终伤害计算，0.001后吸血量也对应降低）
          if (ps.critLifestealRatio > 0) {
            const lifeAmt = Math.round(finalDirectDmg * ps.critLifestealRatio);
            console.log(`[BattleState][Damage] 暴击吸血：critLifestealRatio=${ps.critLifestealRatio} → 回${lifeAmt}HP`);
            this._applyLifesteal(tank, lifeAmt);
          }
        } else {
          SoundManager.hit(finalDirectDmg);
        }
        // 普通吸血 buff（每次直伤都触发，含暴击。按最终伤害计算）
        if (ps.lifestealRatio > 0 && finalDirectDmg > 0) {
          const lifeAmt = Math.round(finalDirectDmg * ps.lifestealRatio);
          console.log(`[BattleState][Damage] 直伤吸血：lifestealRatio=${ps.lifestealRatio} → 回${lifeAmt}HP`);
          this._applyLifesteal(tank, lifeAmt);
        }
      }

      // DoT 叠层
      if (skill.dotStackAdd > 0) {
        let addStacks = skill.dotStackAdd;
        const prevTotal = (target.dotStacks || []).reduce((s, x) => s + (x.count || 0), 0);
        console.log(`[BattleState][DoT] 叠毒前目标总层数=${prevTotal} dotStackAdd=${skill.dotStackAdd}`);
        // DoT获取翻倍/三倍 buff（三倍优先级高于双倍）
        if (ps.dotGainTriple) {
          addStacks *= 3;
          console.log(`[BattleState][DoT] dotGainTriple 三倍 → addStacks=${addStacks}`);
        } else if (ps.dotGainDouble) {
          addStacks *= 2;
          console.log(`[BattleState][DoT] dotGainDouble 翻倍 → addStacks=${addStacks}`);
        }
        // 苔寐战技：≥20 层再+3
        if (skill._bonusDotIfStacked) {
          const current = (target.dotStacks && target.dotStacks.find(s => s.school === tank.school)?.count) || 0;
          if (current >= skill._bonusDotIfStacked.threshold) {
            addStacks += skill._bonusDotIfStacked.extraStacks;
            console.log(`[BattleState][DoT] bonusDotIfStacked 触发：current=${current}≥${skill._bonusDotIfStacked.threshold} → 额外+${skill._bonusDotIfStacked.extraStacks}，addStacks=${addStacks}`);
          }
        }
        target.dotStacks = target.dotStacks || [];
        let stack = target.dotStacks.find(s => s.school === tank.school);
        if (!stack) {
          stack = { school: tank.school, count: 0 };
          target.dotStacks.push(stack);
          console.log(`[BattleState][DoT] 新建毒 stack：school=${tank.school}`);
        }
        const prevCount = stack.count;
        stack.count = Math.min(stack.count + addStacks, this.playerStats.dotStackCap);
        console.log(`[BattleState][DoT] school=${tank.school} 层数：${prevCount}→${stack.count} (上限=${this.playerStats.dotStackCap})`);

        // 苔寐普攻额外叠层
        if (tank.dotStackOnHit > 0 && skill.type === 'basic') {
          const prevCount2 = stack.count;
          stack.count = Math.min(stack.count + tank.dotStackOnHit, this.playerStats.dotStackCap);
          console.log(`[BattleState][DoT] tank.dotStackOnHit=${tank.dotStackOnHit} 普攻叠层：${prevCount2}→${stack.count}`);
        }
        // 玩家 buff：普攻/战技命中时额外叠本流派 dot 层数（TC-03 专属 剧毒共生）
        const psDot = this.playerStats;
        if (psDot.dotStackPerSkillHit > 0 && (skill.type === 'basic' || skill.type === 'skill')) {
          const prevCount3 = stack.count;
          stack.count = Math.min(stack.count + psDot.dotStackPerSkillHit, psDot.dotStackCap);
          console.log(`[BattleState][DoT] ps.dotStackPerSkillHit=${psDot.dotStackPerSkillHit} (${skill.type}) 命中叠层：${prevCount3}→${stack.count}`);
        }
      }

      // 普攻附毒 buff（无属性 dot，按普攻触发）
      if (ps.dotOnHitStacks > 0 && skill.type === 'basic') {
        target.dotStacks = target.dotStacks || [];
        let stack = target.dotStacks.find(s => s.school === 'rogue_dot');
        if (!stack) {
          stack = { school: 'rogue_dot', count: 0 };
          target.dotStacks.push(stack);
        }
        const prevCount = stack.count;
        stack.count = Math.min(stack.count + ps.dotOnHitStacks, this.playerStats.dotStackCap);
        console.log(`[BattleState][DoT] rogue_dot普攻附毒：ps.dotOnHitStacks=${ps.dotOnHitStacks} 层数 ${prevCount}→${stack.count}`);
      }

      // 治疗（同时回复两个坦克，辅助坦克额外 +基础回血）
      if (skill.healRatio > 0 && !ps.disableHeal) {
        const healRatio = skill.healRatio;
        const healPower = tank.healPower || 0;
        // 辅助坦克（治疗型）增加固定基础回血
        const isHealer = (tank.role === 'support' || tank.school === 'heal');
        const healFlat = isHealer ? (this.playerStats.healFlatBonus || 400) : 0;
        // 计算治疗量（按 maxBattleHp 比例 + 固定值）
        const heal = Math.floor(this.maxBattleHp * healRatio * (1 + healPower)) + healFlat;
        // 治疗两个坦克（各加同样量，不溢出）
        let totalHealed = 0;
        for (const t of [this.mainTank, this.supportTank]) {
          if (!t || !t.alive) continue;
          const actualHeal = Math.min(heal, t.maxHp - t.hp);
          t.hp += actualHeal;
          totalHealed += actualHeal;
        }
        // 溢出转护盾
        if (this.playerStats.healOverflowToShield && totalHealed < heal) {
          const overflow = heal - totalHealed;
          this.shield += Math.min(overflow, this.playerStats.shieldMax - this.shield);
        }
        // 同步总血量
        this.battleHp = this.mainTank.hp + this.supportTank.hp;
        this._addFloatingText(`+${heal}`, '#4caf50', 'player');
        SoundManager.heal();
      }

      // 护盾
      if (skill.shieldRatio > 0) {
        const shieldAdd = calcShield(this.maxBattleHp, skill.shieldRatio, tank.shieldPower);
        const result = applyShield({
          shield: this.shield,
          shieldMax: this.playerStats.shieldMax,
          shieldOverMaxAllowed: this.playerStats.shieldOverMaxAllowed || skill.flags?.includes('shield_over_max_allowed'),
        }, shieldAdd);
        this.shield += result.delta;
        this._addFloatingText(`+${shieldAdd}盾`, '#3498db', 'player');
        SoundManager.shield();
      }

      // 状态附加
      if (skill._statusApply) {
        this._applyStatus(skill._statusApply, target);
      }

      // 击杀检查（统一走 _handleKill，包含击杀回血 buff 等）
      if (target.hp <= 0) {
        // Boss 管血切换：还有剩余管血时不标记死亡，直接触发管血切换
        if (target.isBoss && this.bossPhaseIndex < this.bossPhaseCount - 1) {
          this.phase = Phase.BOSS_PHASE_BREAK;
          this.phaseTimer = 0;
          this._applyBossPhaseGifts();
          return;
        }
        target.alive = false;
        target.hp = 0;
        this.av.setAlive(target.uid, false);
        anyKill = true;
        // _handleKill 内部已处理：加能量、击杀回血、_checkBattleEnd
        this._handleKill(target, tank);
        // 若 _handleKill 已触发 _endBattle('victory')，phase 已切走，立即返回避免被后续覆盖
        if (this.phase === Phase.VICTORY || this.phase === Phase.GAME_OVER) {
          return;
        }
      }
    }

    // DoT 坦克终结技：引爆所有敌人身上 10% 毒层数造成毒爆
    // 顺序：先在 for 循环里叠 15 层 DoT，再引爆 10% 毒层（含刚叠的），实现"放大引爆"
    if (skill.type === 'ultimate' && tank.school === 'dot' && skill.flags?.includes('dot_detonate_10pct')) {
      const dotPower = tank.dotPower || 0;
      const transferRatio = tank.dotTransferRatio || 24;
      // 位面加成：每过一个位面 +1000%（位面1=1，位面2=11，位面3=21，累加可叠加）
      const planeDetonateMul = tank.planeDetonateMul || 1;
      console.log(`[BattleState][毒爆] 🔴 万毒归宗引爆：dotPower=${dotPower} transferRatio=${transferRatio} planeDetonateMul=${planeDetonateMul} 存活敌人数=${this.enemies.filter(e=>e.alive).length}`);
      // 快照存活敌人（引爆过程中可能击杀，避免迭代时修改数组）
      const detonateTargets = this.enemies.filter(e => e.alive);
      let detonateAnyKill = false;
      for (const enemy of detonateTargets) {
        if (!enemy.dotStacks || enemy.dotStacks.length === 0) {
          console.log(`[BattleState][毒爆]   跳过 ${enemy.name}：无 dotStacks`);
          continue;
        }
        // 累计目标身上所有 DoT 总层数
        let totalStacks = 0;
        for (const stack of enemy.dotStacks) totalStacks += (stack.count || 0);
        console.log(`[BattleState][毒爆]   ┌ 目标=${enemy.name} 总层数=${totalStacks} HP=${enemy.hp}/${enemy.maxHp}`);
        if (totalStacks <= 0) {
          console.log(`[BattleState][毒爆]   └ 跳过：层数=0`);
          continue;
        }
        // 引爆 10% 层数（向下取整，至少 1 层），含玩家 buff：dotDetonateRatio（额外引爆比例）
        const detonateRatio = 0.10 + (this.playerStats.dotDetonateRatio || 0);
        const explodeStacks = Math.max(1, Math.floor(totalStacks * detonateRatio));
        // 毒爆伤害公式：层数 × dotPower × transferRatio × perStackBonus × planeDetonateMul（每层毒额外 +10%，每位面额外 +150%，均可叠加）
        const perStackBonus = 1 + totalStacks * 0.10;
        const explodeDmg = Math.round(explodeStacks * dotPower * transferRatio * perStackBonus * planeDetonateMul);
        console.log(`[BattleState][毒爆]   ├ 公式：explodeStacks(${explodeStacks}=${totalStacks}×${detonateRatio.toFixed(2)}) × dotPower(${dotPower}) × transferRatio(${transferRatio}) × perStackBonus(${perStackBonus.toFixed(2)}=1+${totalStacks}×10%) × planeDetonateMul(${planeDetonateMul}) = ${explodeDmg}`);
        enemy.hp -= explodeDmg;
        totalDamage += explodeDmg;
        this.totalDamageDealt += explodeDmg;
        // 消耗引爆的层数：按比例从各 stack 削减
        let remaining = explodeStacks;
        for (const stack of enemy.dotStacks) {
          if (remaining <= 0) break;
          const take = Math.min(stack.count || 0, remaining);
          stack.count = (stack.count || 0) - take;
          remaining -= take;
        }
        // 引爆后剩余层数
        let afterStacks = 0;
        for (const stack of enemy.dotStacks) afterStacks += (stack.count || 0);
        console.log(`[BattleState][毒爆]   └ 引爆后：扣层数 ${totalStacks}→${afterStacks} HP ${enemy.hp + explodeDmg}→${enemy.hp}`);
        this._addFloatingText(`毒爆${explodeDmg}`, '#b0ff7a', 'enemy', enemy.uid);
        // ===== v8.3 韧性重构：DoT 毒爆削韧（防止 DoT 炼狱模式位面1跑条跑不过被反杀） =====
        if (skill.flags?.includes('dot_detonate_break')) {
          const toughReducePerStack = 8; // 每层引爆削韧 8（爆伤越高削韧越多）
          const toughReduce = explodeStacks * toughReducePerStack;
          console.log(`[BattleState][毒爆][削韧] 目标=${enemy.name}：explodeStacks=${explodeStacks}×toughReducePerStack=${toughReducePerStack} → toughReduce=${toughReduce}`);
          const detonateBreakDmgRef = { value: 0 };
          this._applyToughReduce(enemy, toughReduce, tank.school, {
            totalDamageRef: detonateBreakDmgRef,
            onBreakTriggered: () => { anyBreak = true; },
            // v8.6：毒爆破韧奖励伤害也吃爆伤加成
            source: tank,
            rng: this.rng,
          });
          if (detonateBreakDmgRef.value > 0) {
            totalDamage += detonateBreakDmgRef.value;
            this._addFloatingText(`破韧${detonateBreakDmgRef.value}`, '#00ffff', 'enemy', enemy.uid);
            console.log(`[BattleState][毒爆][削韧] 毒爆击破奖励伤害：+${detonateBreakDmgRef.value}，累计 totalDamage=${totalDamage}`);
          }
        }
        // 击杀判定（含 Boss 管血切换）
        if (enemy.hp <= 0) {
          console.log(`[BattleState][毒爆]   💀 毒爆击杀 ${enemy.name}！剩余HP=${enemy.hp}`);
          if (enemy.isBoss && this.bossPhaseIndex < this.bossPhaseCount - 1) {
            console.log(`[BattleState][毒爆]   Boss 管血切换：phaseIndex=${this.bossPhaseIndex}/${this.bossPhaseCount-1}`);
            this.phase = Phase.BOSS_PHASE_BREAK;
            this.phaseTimer = 0;
            this._applyBossPhaseGifts();
            return;
          }
          enemy.alive = false;
          enemy.hp = 0;
          this.av.setAlive(enemy.uid, false);
          detonateAnyKill = true;
          this._handleKill(enemy, tank);
          if (this.phase === Phase.VICTORY || this.phase === Phase.GAME_OVER) return;
        }
      }
      anyKill = anyKill || detonateAnyKill;
      console.log(`[BattleState][毒爆] 引爆结束，anyKill=${anyKill}，累计总伤害=${totalDamage}`);
      // 引爆视觉特效
      this._addEffect('break_flash', { duration: 400 });
    }

    // 播放技能类别主音效
    if (skill.type === 'basic') {
      SoundManager.basic(tank.school);
    } else if (skill.type === 'skill') {
      SoundManager.skill(tank.school);
    } else if (skill.type === 'ultimate') {
      SoundManager.ultimate(tank.school);
    }

    // 演出（附带 anyBreak / tankSlot / school 供渲染器决定攻击特效类型）
    this._startAnimation('player_attack', {
      tank,
      tankSlot: tank.slot,
      school: tank.school,
      skill,
      targets,
      totalDamage,
      anyBreak,
      anyKill,
      duration: 800,
    });
  }

  _applyStatus(statusApply, target) {
    if (statusApply.target === 'self' || statusApply.target === 'main') {
      // 敌人给自己上 buff
      target.statuses.push({ ...statusApply, turnsLeft: statusApply.turns });
    }
  }

  _autoBattleAct() {
    const decision = this.ai.decide(this);
    if (decision) {
      this._executePlayerAction(decision.tankSlot, decision.skillType, decision.targetId);
    }
  }

  _checkAutoBattleTakeover() {
    // 终结技自动放
    const autoCfg = getAutoBattle();
    if (autoCfg.ultimateAutoFire) {
      if (this.mainTank.energy >= this.mainTank.energyMax) {
        const target = this.ai.selectUltimateTarget(this, 'main');
        if (target) {
          this.ultimateQueue.push({ tank: this.mainTank, skill: this.mainTank.ultimate, targetId: target.uid });
        }
      }
      if (this.supportTank.energy >= this.supportTank.energyMax) {
        const target = this.ai.selectUltimateTarget(this, 'support');
        if (target) {
          this.ultimateQueue.push({ tank: this.supportTank, skill: this.supportTank.ultimate, targetId: target.uid });
        }
      }
    }
  }

  _playNextUltimate() {
    if (this.ultimateQueue.length === 0) return;
    const { tank, skill, targetId } = this.ultimateQueue.shift();
    tank.energy = 0;

    // 暂停 AV 时钟
    this._savedPhase = this.phase;
    this.phase = Phase.ULTIMATE_PLAYING;
    this.phaseTimer = 0;

    // 执行终结技效果
    this._applySkillEffect(tank, skill, targetId);

    // 演出
    this._startAnimation('ultimate', {
      tank,
      tankSlot: tank.slot,
      school: tank.school,
      skill,
      targets: this.enemies.filter(e => e.alive),
      duration: 1200,
    });
  }

  _finishUltimate() {
    // 若 _applySkillEffect 已将 phase 切到 VICTORY/GAME_OVER/BOSS_PHASE_BREAK，不再覆盖
    if (this.phase === Phase.VICTORY || this.phase === Phase.GAME_OVER
        || this.phase === Phase.BOSS_PHASE_BREAK || this.phase === Phase.DEFEAT) {
      return;
    }
    // ★修复：终结技可能清空当前波次，原逻辑仅恢复 _savedPhase 导致多波次关卡卡死在 WAITING_INPUT
    if (this._checkWaveClear()) {
      this.ultimateQueue.length = 0;
      if (this.currentWaveIndex < this.waves.length - 1) {
        this._previousWaveMaxDot = this._getMaxDotStack();
        this.currentWaveIndex += 1;
        this.phase = Phase.WAVE_TRANSITION;
        this.phaseTimer = 0;
        console.log(`[BattleState][Ultimate] 终结技清空波次，进入 WAVE_TRANSITION → 第${this.currentWaveIndex + 1}波`);
        return;
      } else {
        this._endBattle('victory');
        return;
      }
    }
    this.phase = this._savedPhase || Phase.WAITING_INPUT;
    this.phaseTimer = 0;
  }

  _finishAction() {
    // 行动数 +1（保留计数用于 HUD 显示，但不再触发超时失败）
    this.actionCount += 1;

    // 检查 Boss 管切换
    if (this._checkBossPhaseBreak()) {
      this.phase = Phase.BOSS_PHASE_BREAK;
      this.phaseTimer = 0;
      this._applyBossPhaseGifts();
      return;
    }

    // 检查波次切换
    if (this._checkWaveClear()) {
      this.ultimateQueue.length = 0; // 清空终结技队列，防止波次切换期间播放过时终结技
      if (this.currentWaveIndex < this.waves.length - 1) {
        this._previousWaveMaxDot = this._getMaxDotStack();
        this.currentWaveIndex += 1;
        this.phase = Phase.WAVE_TRANSITION;
        this.phaseTimer = 0;
        return;
      } else {
        // 所有波次清空 → 胜利
        this._endBattle('victory');
        return;
      }
    }

    // 行动数上限已取消：不再触发 timeout 失败

    // 进入下一个行动者
    this._advanceToNextActor();
  }

  _checkBossPhaseBreak() {
    const boss = this.enemies.find(e => e.isBoss && e.alive);
    if (!boss) return false;
    if (boss.hp > 0) return false;
    if (this.bossPhaseIndex >= this.bossPhaseCount - 1) return false;
    return true;
  }

  _applyBossPhaseGifts() {
    const gifts = getBossPhaseGifts();
    // ① 额外行动点（这里简化为重置 actionCount）
    this.actionCount = 0;
    // ② HP 回复 15%：真实加到双坦身上（各加一半，优先回满血的坦克先吃）
    const totalHeal = Math.floor(this.maxBattleHp * gifts.healRatio);
    let remainingHeal = totalHeal;
    console.log(`[BattleState][Boss-Phase] ② Boss切管回血：totalHeal=${totalHeal} gifts.healRatio=${gifts.healRatio}`);
    // 先按存活坦克列表分配
    const aliveTanks = [this.mainTank, this.supportTank].filter(t => t && t.alive);
    if (aliveTanks.length > 0) {
      const perTank = Math.floor(remainingHeal / aliveTanks.length);
      for (const t of aliveTanks) {
        const canHeal = Math.min(perTank, t.maxHp - t.hp);
        t.hp += canHeal;
        remainingHeal -= canHeal;
        console.log(`[BattleState][Boss-Phase]   ${t.slot}坦 HP +${canHeal} → ${t.hp}/${t.maxHp}，剩余待分配=${remainingHeal}`);
      }
      // 溢出部分：给还能继续加的坦克
      if (remainingHeal > 0) {
        for (const t of aliveTanks) {
          if (remainingHeal <= 0) break;
          const canHeal = Math.min(remainingHeal, t.maxHp - t.hp);
          t.hp += canHeal;
          remainingHeal -= canHeal;
        }
      }
      // 最后溢出转护盾
      if (remainingHeal > 0 && this.playerStats.healOverflowToShield) {
        const shieldAdd = Math.min(remainingHeal, this.playerStats.shieldMax - this.shield);
        this.shield += shieldAdd;
        console.log(`[BattleState][Boss-Phase]   溢出转护盾 +${shieldAdd}，护盾=${this.shield}/${this.playerStats.shieldMax}`);
      }
    }
    // 同步 battleHp（永远以双坦相加为准，防止漂移）
    this.battleHp = (this.mainTank?.hp || 0) + (this.supportTank?.hp || 0);
    console.log(`[BattleState][Boss-Phase]   同步后 battleHp=${this.battleHp} mainHp=${this.mainTank?.hp||0} supHp=${this.supportTank?.hp||0}`);

    // ③ 主战坦克 2 回合 ATK +25%（简化为加 buff）
    this.mainTank.atkBuff = { ratio: gifts.atkBuffMul, turns: gifts.atkBuffTurns };
    console.log(`[BattleState][Boss-Phase] ③ ATK Buff: ratio=${gifts.atkBuffMul} turns=${gifts.atkBuffTurns}`);
    // ④ 演出
    this._addEffect('boss_phase_break_banner', { duration: 1500 });

    // Boss 进入下一管
    this.bossPhaseIndex += 1;
    const boss = this.enemies.find(e => e.isBoss);
    if (boss) {
      boss.hp = boss.maxHp; // 重置管血
      boss.toughness = boss.maxToughness;
      boss.isBroken = false;
      boss.stunTurns = 0;
      console.log(`[BattleState][Boss-Phase] Boss 切管完成：phaseIndex=${this.bossPhaseIndex}/${this.bossPhaseCount-1} HP=${boss.hp}/${boss.maxHp} 韧性=${boss.toughness}/${boss.maxToughness}`);
      // ⑤ ★关键修复：重置 Boss AV（切管后Boss重新开始计算行动，不再贴近归零立即行动）
      if (this.av) {
        const bossSpd = (boss.baseStats && boss.baseStats.spd) || 100;
        this.av.reset(boss.uid, bossSpd);
        console.log(`[BattleState][Boss-Phase][AV] Boss AV 重置：uid=${boss.uid} spd=${bossSpd} 新AV=${(this.av.AV_BASE/bossSpd).toFixed(2)}`);
      }
    }
    // 飘字提示
    this._addFloatingText('切管!', '#ff5722', 'enemy', boss?.uid);
    this._addFloatingText(`+${totalHeal}`, '#4caf50', 'player');
  }

  _finishBossPhaseBreak() {
    this.phase = Phase.WAITING_INPUT;
    this.phaseTimer = 0;
    this._advanceToNextActor();
  }

  _checkWaveClear() {
    return this.enemies.every(e => !e.alive);
  }

  _getMaxDotStack() {
    let max = 0;
    for (const e of this.enemies) {
      if (e.dotStacks) {
        for (const s of e.dotStacks) {
          if (s.count > max) max = s.count;
        }
      }
    }
    return max;
  }

  _finishWaveTransition() {
    this._spawnWave(this.currentWaveIndex);
    // 重新注册 AV（新一波敌人 + 现有玩家坦克）
    this.av = new ActionValueSystem();
    this.av.register({ id: 'main', type: UnitType.MAIN_TANK, spd: this.mainTank.spd, alive: this.mainTank.alive });
    this.av.register({ id: 'support', type: UnitType.SUPPORT_TANK, spd: this.supportTank.spd, alive: this.supportTank.alive });
    for (const e of this.enemies) {
      // ★修复：波次切换新敌人也使用 avPushOnSpawn（与 _initBattle 注册逻辑一致，防止新波敌人立即插队）
      const avPush = (e.baseStats && e.baseStats.avPushOnSpawn) || 0;
      this.av.register({ id: e.uid, type: UnitType.ENEMY, spd: e.baseStats.spd, alive: true }, avPush * 100);
      console.log(`[BattleState][Wave] 新波次注册敌人AV：uid=${e.uid} spd=${e.baseStats.spd} avPush=${avPush}（推条${avPush*100}）`);
    }
    this.actionCount = 0; // 重置行动数（双波次合计计数简化为各波独立）

    this.phase = Phase.WAITING_INPUT;
    this.phaseTimer = 0;
    this._advanceToNextActor();
  }

  _checkBattleEnd() {
    if (this.enemies.every(e => !e.alive)) {
      if (this.currentWaveIndex < this.waves.length - 1) {
        // 还有下一波，不结束
        return;
      }
      this._endBattle('victory');
    }
  }

  /**
   * 战斗胜利后解锁对应成就。
   * - first_battle: 完成第一场战斗
   * - first_boss: 击败第一位面 Boss
   * - max_coins: 持有 99+ 金币
   */
  _unlockBattleAchievements(stageType) {
    if (!this.save || typeof this.save.unlockAchievement !== 'function') return;
    try {
      // 初战告捷
      this.save.unlockAchievement('first_battle');
      // 弑星者：击败第一位面 Boss
      if (stageType === 'boss') {
        const planeId = (this.plane && this.plane.id) || (this.profile.planeIndex || 0) + 1;
        if (planeId === 1) {
          this.save.unlockAchievement('first_boss');
        }
      }
      // 财富自由：持有 99+ 金币
      if (this.profile.coins >= 99) {
        this.save.unlockAchievement('max_coins');
      }
    } catch (e) {
      console.warn('[BattleState] 成就解锁失败：', e);
    }
  }

  _endBattle(result) {
    this.result = result;
    // 防御性初始化计数器（防存档/迁移时为 null）
    if (typeof this.profile.totalClearedStages !== 'number') this.profile.totalClearedStages = 0;
    if (typeof this.profile.winStreak !== 'number') this.profile.winStreak = 0;
    if (typeof this.profile.loseStreak !== 'number') this.profile.loseStreak = 0;
    if (typeof this.profile.nameSaberTriggered !== 'number') this.profile.nameSaberTriggered = 0;
    if (typeof this.profile.coins !== 'number') this.profile.coins = 0;

    const stageType = (this.stage && this.stage.type) || 'normal';
    const coinCfg = getCoinSystem();
    let gameOver = false;

    if (result === 'victory') {
      // 胜利结算
      this.profile.pilotHp = Math.min(this.profile.pilotHp + getPilotHp().onVictoryGain, getPilotHp().max);
      this.profile.winStreak += 1;
      this.profile.loseStreak = 0;
      this.profile.totalClearedStages += 1;

      // 金币：通过关卡固定获得 4 金币
      let gained = 4;
      this.profile.coins = clamp(this.profile.coins + gained, 0, coinCfg.max);
      this._lastCoinGain = { base: 4, stageType, streak: 0, interest: 0, total: gained };

      // 成就解锁
      this._unlockBattleAchievements(stageType);

      this.phase = Phase.VICTORY;
    } else {
      // 失败/超时
      this.profile.loseStreak += 1;
      this.profile.winStreak = 0;
      this.profile.prevLoseStreak = this.profile.loseStreak;

      // 扣 PilotHP
      let R = 0;
      if (result === 'timeout') {
        R = calcRemainingHpRatio(this.enemies);
      } else {
        R = 1; // 血量耗尽，全责
      }
      const planeIdx = (this.plane && this.plane.id) ? (this.plane.id - 1) : (this.profile.planeIndex || 0);
      const penalty = calcFailPenalty(stageType, planeIdx, R, getPilotHp());
      this.profile.pilotHp -= penalty;
      this._lastPenalty = penalty;

      // 检查名刀
      if (this.profile.pilotHp <= 0) {
        if (this.profile.nameSaberTriggered < this.profile.nameSaberMaxCharges) {
          // 触发名刀
          this.profile.nameSaberTriggered += 1;
          this.profile.pilotHp = getNameSaber().healTo;
          this._addEffect('name_saber', { duration: 1500 });
        } else {
          // 真·Game Over
          gameOver = true;
        }
      }
      // 失败后也推进一关（与胜利流程一致：商店 → 下一关），除非真·Game Over
      if (!gameOver) {
        this.profile.totalClearedStages += 1;
        // 金币：失败/超时也获得 4 金币
        let gained = 4;
        this.profile.coins = clamp(this.profile.coins + gained, 0, coinCfg.max);
        this._lastCoinGain = { base: 4, stageType, streak: 0, interest: 0, total: gained };
      }
      this.phase = gameOver ? Phase.GAME_OVER : (result === 'timeout' ? Phase.TIMEOUT : Phase.DEFEAT);
    }

    this.phaseTimer = 0;
  }

  _exitToBuffShop() {
    // 保存进度：即使 save 出错也要进入下一关，避免卡死在结算界面
    try {
      if (this.save && typeof this.save.saveSave === 'function') {
        this.save.saveSave(this.profile);
      }
    } catch (e) {
      console.warn('[BattleState] saveSave 失败，继续推进流程：', e);
    }
    // 把本场金币收益信息一并传给商店，便于显示
    const payload = {
      stage: this.stage,
      plane: this.plane,
      profile: this.profile,
      levelSystem: this.levelSystem,
      runState: this.runState,
      run: this.run,
    };
    if (this._lastCoinGain) payload.lastCoinGain = this._lastCoinGain;
    if (this._lastPenalty != null) payload.lastPenalty = this._lastPenalty;
    this.done('buff_shop', payload);
  }

  _exitAfterDefeat() {
    if (this.phase === Phase.GAME_OVER) {
      // 真·Game Over：发放部分经验后清档
      this._grantDefeatExp();
      this.save.clearRunSave();
      this.done('game_over', { reason: 'pilot_hp_depleted', profile: this.profile });
    } else {
      // 名刀保命或仍有 HP：重试本场
      this.save.saveSave(this.profile);
      this.done('battle', {
        stage: this.stage,
        plane: this.plane,
        profile: this.profile,
        levelSystem: this.levelSystem,
        runState: this.runState,
      });
    }
  }

  /**
   * 中途退出：保存进度、清本轮 run、回到主菜单。
   */
  _exitToMainMenu() {
    try {
      this.save.saveSave(this.profile);
    } catch (_) {}
    try {
      this.save.clearRunSave();
    } catch (_) {}
    try {
      if (typeof this.setRun === 'function') this.setRun(null);
    } catch (_) {}
    this.done('main_menu');
  }

  /**
   * 失败 Game Over 时发放部分经验（基于已通关位面数）。
   */
  _grantDefeatExp() {
    if (!this.levelSystem) return;
    const diffMul = { easy: 1.0, normal: 1.5, hard: 2.0, nightmare: 3.0, inferno: 5.0 };
    const planeCount = this.profile.planeIndex || 0;
    const baseExp = 40 * planeCount;
    const mul = diffMul[this.profile.difficulty] || 1.0;
    const totalExp = Math.round(baseExp * mul);
    if (totalExp > 0) {
      this.levelSystem.grantExp(totalExp, `${this.profile.difficulty}_defeat_p${planeCount}`);
    }
  }

  // ============ 演出/特效管理 ============

  _startAnimation(type, data) {
    this.currentAnimation = { type, ...data, elapsed: 0 };
  }

  _updateAnimations(dtMs) {
    if (!this.currentAnimation) return;
    this.currentAnimation.elapsed += dtMs;
    if (this.currentAnimation.elapsed >= (this.currentAnimation.duration || 800)) {
      this.currentAnimation = null;
    }
  }

  _addFloatingText(text, color, target = 'player', targetUid = null) {
    let x, y;
    if (target === 'enemy' && targetUid) {
      // 找到敌人实际位置（_drawEnemies 会填充 enemyRects）
      const pos = this.enemyRects && this.enemyRects[targetUid];
      if (pos) {
        x = pos.cx + (Math.random() - 0.5) * 40;
        y = pos.cy - pos.r - 20 - Math.random() * 20;
      } else {
        x = Math.random() * 200 + 540;
        y = 160;
      }
    } else if (target === 'player') {
      // 玩家坦克卡片上沿附近
      const rect = this.tankRects && (this.tankRects.main || this.tankRects.support);
      if (rect) {
        x = rect.cx + (Math.random() - 0.5) * 60;
        y = rect.cy - 80 - Math.random() * 20;
      } else {
        x = Math.random() * 200 + 540;
        y = 540;
      }
    } else {
      x = Math.random() * 200 + 540;
      y = 360;
    }
    this.floatingTexts.push({
      text, color, target, targetUid,
      x, y,
      vy: -1.2,
      life: 900,
      elapsed: 0,
    });
  }

  _updateFloatingTexts(dtMs) {
    for (const ft of this.floatingTexts) {
      ft.elapsed += dtMs;
      ft.y += ft.vy * (dtMs / 16);
    }
    this.floatingTexts = this.floatingTexts.filter(ft => ft.elapsed < ft.life);

    // 更新屏幕级特效（break_flash / crit_shake / ...）elapsed 并清理已结束
    for (const fx of this.effects) {
      fx.elapsed = (fx.elapsed || 0) + dtMs;
    }
    this.effects = this.effects.filter(fx => {
      const dur = fx.duration || 500;
      return (fx.elapsed || 0) < dur;
    });
  }

  _addEffect(type, data) {
    this.effects.push({ type, ...data, elapsed: 0 });
  }

  // ============ 渲染 ============

  render(ctx, w, h) {
    this.renderer.render(ctx, w, h, this);
  }

  // ============ 玩家操作接口 ============

  toggleAutoBattle() {
    this.autoBattle = !this.autoBattle;
  }

  cycleSpeedMode() {
    const levels = getSpeedMode().levels;
    const idx = levels.indexOf(this.speedMode);
    this.speedMode = levels[(idx + 1) % levels.length];
  }

  togglePause() {
    this.paused = !this.paused;
  }

  /**
   * 暂停弹窗（继续/重新开始/退出）的按钮热区，1280×720 逻辑坐标。
   * BattleRenderer 与命中检测共享此布局，避免两套坐标分裂。
   */
  _getPauseDialogRects() {
    const w = 1280, h = 720;
    const cx = w / 2, cy = h / 2;
    const btnW = 180, btnH = 50, gap = 20;
    const totalW = 3 * btnW + 2 * gap;
    const startX = cx - totalW / 2;
    const btnY = cy + 40;
    return [
      { x: startX,                y: btnY, w: btnW, h: btnH, action: 'resume'  },
      { x: startX + btnW + gap,   y: btnY, w: btnW, h: btnH, action: 'restart' },
      { x: startX + 2*(btnW+gap), y: btnY, w: btnW, h: btnH, action: 'exit'    },
    ];
  }

  _restartBattle() {
    this.paused = false;
    // 保存关键上下文后重新初始化战斗（保留 stage/plane/profile/...）
    const payload = {
      stage: this.stage,
      plane: this.plane,
      profile: this.profile,
      levelSystem: this.levelSystem,
      runState: this.runState,
    };
    this.reset();
    this.stage = payload.stage;
    this.plane = payload.plane;
    this.profile = payload.profile;
    this.levelSystem = payload.levelSystem;
    this.runState = payload.runState;
    this._initBattle();
  }

  exit() {
    this._unbindInput();
  }
}

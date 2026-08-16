/**
 * RogueRun.js
 * -----------------------------------------------------------------------------
 * 单局 Roguelike 流程管理器。对应设计文档 §5 位面与关卡结构 / §7.7 金币结算。
 *
 * 职责：
 *   1. 维护当前局进度（planeIndex / stageIndex）
 *   2. 推进到下一关
 *   3. 处理位面结算（坦克切换 + 重选增益）
 *   4. 处理金币结算（基础+加成+连胜+利息）
 *   5. 处理名刀重置（每局开始）
 *   6. 处理 Game Over（清档）
 *
 * 状态：
 *   runState: {
 *     runId, difficulty, startedAt,
 *     enemyModifierIds, playerModifierIds,  // 每场战斗重新 roll（rerollEachBattle）
 *     nameSaberTriggeredReset: true,        // 每局开始重置名刀计数
 *   }
 */

import {
  getCoinSystem, getDifficulty, getPilotHp, getNameSaber, getLevelSystem,
  getPlanes, getStage,
} from './configLoader.js?v=20260817_06';
import { rollEnemyModifiers, rollPlayerModifiers } from './EnemyScaler.js?v=20260817_06';
import { createPlayerProfile, clampCoins } from './PlayerProfile.js?v=20260817_06';
import { Rng } from '../utils/utils.js?v=20260817_06';

export class RogueRun {
  constructor(save, levelSystem) {
    this.save = save;
    this.levelSystem = levelSystem;
    this.rng = new Rng();
    this.profile = null;
    this.runState = null;
  }

  /**
   * 开始新局。
   * @param {string} difficulty - 难度 key
   * @param {string} mainTankId - 主战坦克 ID
   * @param {string} supportTankId - 辅助坦克 ID
   */
  startNewRun(difficulty, mainTankId, supportTankId) {
    this.profile = createPlayerProfile(difficulty, this.levelSystem);
    this.profile.mainTankId = mainTankId;
    this.profile.supportTankId = supportTankId;

    // 名刀重置
    this.profile.nameSaberTriggered = 0;

    // 修饰器 roll（首场）
    this.runState = {
      runId: `run_${Date.now()}`,
      difficulty,
      startedAt: Date.now(),
      enemyModifierIds: rollEnemyModifiers(difficulty, this.rng),
      playerModifierIds: rollPlayerModifiers(difficulty, this.rng),
    };

    // 存档
    this.save.saveSave(this.profile);
    return this.profile;
  }

  /**
   * 从存档恢复局。
   */
  resumeRun() {
    const data = this.save.loadSave();
    if (!data || !data.profile) return null;
    this.profile = data.profile;

    // 重新 roll 修饰器（rerollEachBattle）
    this.runState = {
      runId: `run_${this.profile.createdAt}`,
      difficulty: this.profile.difficulty,
      startedAt: this.profile.createdAt,
      enemyModifierIds: rollEnemyModifiers(this.profile.difficulty, this.rng),
      playerModifierIds: rollPlayerModifiers(this.profile.difficulty, this.rng),
    };
    return this.profile;
  }

  /**
   * 获取当前关卡数据。
   * @returns {{ plane, stage } | null}
   */
  getCurrentStage() {
    const planes = getPlanes();
    const plane = planes[this.profile.planeIndex];
    if (!plane) return null;
    const stage = plane.stages[this.profile.stageIndex];
    if (!stage) return null;
    return { plane, stage };
  }

  /**
   * 推进到下一关。
   * 如果当前位面所有关都打完，进入下一位面。
   * 如果所有位面都打完，全通关。
   */
  advanceToNextStage() {
    const planes = getPlanes();
    const plane = planes[this.profile.planeIndex];
    this.profile.stageIndex += 1;

    if (this.profile.stageIndex >= plane.stages.length) {
      // 位面完成
      this.profile.planeIndex += 1;
      this.profile.stageIndex = 0;

      if (this.profile.planeIndex >= planes.length) {
        // 全通关
        return { type: 'game_complete' };
      }
      // 位面结算：触发坦克切换
      return { type: 'plane_complete', plane };
    }

    return { type: 'next_stage' };
  }

  /**
   * 每场战斗开始时重新 roll 修饰器（rerollEachBattle）。
   */
  rerollModifiers() {
    this.runState.enemyModifierIds = rollEnemyModifiers(this.profile.difficulty, this.rng);
    this.runState.playerModifierIds = rollPlayerModifiers(this.profile.difficulty, this.rng);
  }

  /**
   * 金币结算（胜利）。
   * §7.7.4 伪代码实现。
   * 规则：基础金币按当前位面查表（第 1/2 位面 4 金币，第 3 位面 8 金币），
   *       每次连胜都有额外金币（streakTable[winStreak-1]），精英/BOSS 关有加成，利息照常。
   * @param {Object} stage - 关卡数据
   * @returns {Object} 结算明细 { before, base, stageBonus, streak, loseStreakBonus, interest, total, after }
   */
  settleVictoryCoins(stage) {
    const coinCfg = getCoinSystem();
    const before = this.profile.coins;

    // 位面基础金币：优先查 planeBaseVictory，无配置回退到 baseVictory
    const planeIdx = this.profile.planeIndex || 0;
    const planeBases = coinCfg.planeBaseVictory;
    let baseGain;
    if (Array.isArray(planeBases) && planeBases[planeIdx] != null) {
      baseGain = planeBases[planeIdx];
    } else {
      baseGain = coinCfg.baseVictory;
    }
    let gained = baseGain;

    // 关卡加成
    let stageBonus = 0;
    if (stage.type === 'elite') stageBonus += coinCfg.eliteBonus;
    if (stage.type === 'boss') stageBonus += coinCfg.bossKillBonus;
    gained += stageBonus;

    // 连胜（每次胜利都有额外金币）
    this.profile.winStreak += 1;
    this.profile.loseStreak = 0;
    const streakIdx = Math.min(this.profile.winStreak, coinCfg.streakCapAtLayer) - 1;
    const streakBonus = coinCfg.streakTable[streakIdx] || 0;
    gained += streakBonus;

    // 连败转胜保底
    let loseStreakBonus = 0;
    if (this.profile.prevLoseStreak > 0) {
      const idx = Math.min(this.profile.prevLoseStreak, coinCfg.streakCapAtLayer) - 1;
      loseStreakBonus = coinCfg.streakTable[idx] || 0;
      gained += loseStreakBonus;
      this.profile.prevLoseStreak = 0;
    }

    // 利息
    const interest = Math.min(coinCfg.interestMax, Math.floor(before / coinCfg.interestPer10Coins));
    gained += interest;

    // 入袋 + 上限
    this.profile.coins = clampCoins(before + gained, coinCfg.max);

    return {
      before, base: baseGain, stageBonus,
      streak: streakBonus, loseStreakBonus, interest,
      total: gained, after: this.profile.coins,
    };
  }

  /**
   * 失败结算（不扣金币，但累加连败）。
   */
  settleDefeat() {
    this.profile.loseStreak += 1;
    this.profile.winStreak = 0;
    this.profile.prevLoseStreak = this.profile.loseStreak;
    // 金币 = 0，无利息
  }

  /**
   * 商店消费。
   * @param {number} cost
   */
  spendCoins(cost) {
    const coinCfg = getCoinSystem();
    this.profile.coins = clampCoins(this.profile.coins - cost, coinCfg.max);
  }

  /**
   * 添加 buff 到 playerBuffs（处理同名叠层）。
   * @param {Object} buff
   */
  addBuff(buff) {
    const coinCfg = getCoinSystem();
    const existing = this.profile.playerBuffs.find(b => b.id === buff.id);
    if (existing) {
      existing.stacks = Math.min(existing.stacks + 1, coinCfg.maxStack);
    } else {
      this.profile.playerBuffs.push({ ...buff, stacks: 1 });
    }
  }

  /**
   * 保存进度。
   */
  saveProgress() {
    this.save.saveSave(this.profile);
  }

  /**
   * 真·Game Over：清档。
   */
  triggerGameOver() {
    this.save.clearRunSave();
    this.profile = null;
    this.runState = null;
  }

  /**
   * 位面结算后切换坦克。
   * §3.3：切换任意一辆坦克 → 触发重选增益流程。
   * @param {string} newMainId
   * @param {string} newSupportId
   * @returns {Object} { tankChanged: boolean, rerollCount: number }
   */
  switchTanks(newMainId, newSupportId) {
    const tankChanged = newMainId !== this.profile.mainTankId || newSupportId !== this.profile.supportTankId;
    this.profile.mainTankId = newMainId;
    this.profile.supportTankId = newSupportId;

    if (tankChanged) {
      // 重选增益：清空旧 PlayerStats → 重走 N 次商店
      this.profile.playerBuffs = [];
    }

    return {
      tankChanged,
      rerollCount: tankChanged ? Math.min(this.profile.totalClearedStages, 5) : 0,
    };
  }
}

/**
 * BuffShopState.js
 * -----------------------------------------------------------------------------
 * 增益商店状态。对应设计文档 §6 增益商店系统。
 *
 * 功能：
 *   1. 货架刷新出 3 张 buff 卡（按 §6.3 稀有度概率曲线）
 *   2. 购买（扣金币、加入 playerBuffs、清空该位置）
 *   3. 刷新（按位面价格收费、保留锁定卡）
 *   4. 锁卡（最多锁 1 张）
 *   5. 离店（至少买 1 张后可点；金币不足防卡死强制放行）
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { Button, drawPanel, drawTitle, screenToLogical } from '../utils/UiKit.js?v=20260817_06';
import { getBuffs, getCoinSystem, getPlaneScaling, getBuffPool } from '../core/configLoader.js?v=20260817_06';
import { Rng, clamp } from '../utils/utils.js?v=20260817_06';

const RARITY_COLOR = {
  common: '#95a5a6',
  rare:   '#f1c40f',
  epic:   '#9b59b6',
};

const RARITY_NAME = {
  common: '普通',
  rare:   '稀有',
  epic:   '史诗',
};

export class BuffShopState extends GameState {
  constructor() {
    super();
    this.buttons = [];
    this._mouseBound = false;
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
  }

  enter(ctx, done, payload, gameCtx) {
    super.enter(ctx, done, payload, gameCtx);
    this.stage = payload.stage;
    this.plane = payload.plane;
    this.profile = payload.profile;
    this.levelSystem = payload.levelSystem || this.levelSystem;
    this.runState = payload.runState;
    this.run = payload.run || this.run;
    this.rng = new Rng();
    this.shopSlots = [null, null, null];
    this.lockedIndex = -1;
    this.purchasedCount = 0;
    // 标记：从位面结算进入的重选商店（不推进关卡，避免跳关）
    this.fromPlaneResult = payload.rerollRemaining != null && payload.rerollRemaining > 0;
    this.rerollRemaining = Math.max(0, payload.rerollRemaining || 0);
    this._refreshShop(true);
    this._buildButtons();
    if (!this._mouseBound) {
      const canvas = ctx.canvas;
      canvas.addEventListener('mousemove', this._onMouseMove);
      canvas.addEventListener('mousedown', this._onMouseDown);
      canvas.addEventListener('mouseup', this._onMouseUp);
      this._mouseBound = true;
    }
  }

  exit() {
    if (this._mouseBound) {
      const canvas = this.ctx.canvas;
      canvas.removeEventListener('mousemove', this._onMouseMove);
      canvas.removeEventListener('mousedown', this._onMouseDown);
      canvas.removeEventListener('mouseup', this._onMouseUp);
      this._mouseBound = false;
    }
  }

  _getRarityWeights() {
    // 基础权重来自 config.buffPool.rarityWeight（common/rare/epic = 60/30/10）
    const buffPoolCfg = getBuffPool ? getBuffPool() : { rarityWeight: { common: 60, rare: 30, epic: 10 } };
    const base = buffPoolCfg?.rarityWeight || { common: 60, rare: 30, epic: 10 };
    const planeId = this.plane?.id ?? 1;
    const stageId = this.stage?.stage ?? this.stage?.stageId ?? 1;

    // 按位面+关卡进度逐步提高稀有/至尊出现率
    // 位面1(1-4): common -0%  rare +0%   epic +0%
    // 位面1(5-8): common -5%  rare +3%   epic +2%
    // 位面2(1-4): common -10% rare +6%   epic +4%
    // 位面2(5-8): common -15% rare +9%   epic +6%
    // 位面3(1-4): common -20% rare +12%  epic +8%
    // 位面3(5-8): common -25% rare +15%  epic +10%
    const lateStage = stageId >= 5 ? 1 : 0;
    const offset = {
      common: -(planeId - 1) * 10 - lateStage * 5,
      rare:    (planeId - 1) * 6 + lateStage * 3,
      epic:    (planeId - 1) * 4 + lateStage * 2,
    };
    const weights = {
      common: Math.max(10, (base.common || 60) + offset.common),
      rare:   Math.max(10, (base.rare   || 30) + offset.rare),
      epic:   Math.max(5,  (base.epic   || 10) + offset.epic),
    };
    // 归一化为 0-1 概率
    const total = weights.common + weights.rare + weights.epic;
    return {
      common: weights.common / total,
      rare:   weights.rare   / total,
      epic:   weights.epic   / total,
    };
  }

  _rollBuff() {
    const buffs = getBuffs();
    const weights = this._getRarityWeights();
    // v8.5 坦克专属 buff 过滤：专属 buff（含 tankId）仅当该坦克出战（主/辅）时才纳入卡池
    const mainId = this.profile?.mainTankId;
    const supId = this.profile?.supportTankId;
    const validTankIds = new Set();
    if (mainId) validTankIds.add(mainId);
    if (supId) validTankIds.add(supId);
    const filterTankExclusive = (b) => {
      if (!b.tankId) return true; // 通用 buff 无限制
      return validTankIds.has(b.tankId);
    };

    // 按 rarity 概率抽取；若该 rarity 下过滤后无候选，则降级到 common 保底
    const tryRarities = [];
    const r = this.rng.next();
    if (r < weights.common) tryRarities.push('common');
    else if (r < weights.common + weights.rare) tryRarities.push('rare', 'common');
    else tryRarities.push('epic', 'rare', 'common');

    for (const rarity of tryRarities) {
      const candidates = buffs.filter(b => b.rarity === rarity).filter(filterTankExclusive);
      if (candidates.length > 0) {
        const picked = this.rng.pick(candidates);
        if (picked.tankId) console.log(`[BuffShopState] ✨ 刷出坦克专属 buff：${picked.name} (tankId=${picked.tankId})`);
        return picked;
      }
      if (tryRarities.indexOf(rarity) === 0) {
        console.warn(`[BuffShopState] rarity=${rarity} 经坦克专属过滤后无候选，降级到下一稀有度`);
      }
    }
    // 终极兜底：返回 buffs[0]（坚壁之心 common 通用）
    console.warn('[BuffShopState] 所有稀有度过滤后均无有效候选，返回兜底 buff 坚壁之心');
    return buffs[0];
  }

  _refreshShop(initial = false) {
    const coinCfg = getCoinSystem();
    if (!initial) {
      const planeId = this.plane?.id ?? 1;
      const cost = coinCfg.refreshPrice?.[planeId - 1] ?? 1;
      if ((this.profile?.coins ?? 0) < cost) return;
      this.profile.coins -= cost;
    }

    for (let i = 0; i < this.shopSlots.length; i++) {
      if (i === this.lockedIndex && this.shopSlots[i]) continue;
      this.shopSlots[i] = this._rollBuff();
    }
  }

  _buildButtons() {
    this.buttons = [];
    const cardW = 280, cardH = 380, gap = 40;
    const totalW = 3 * cardW + 2 * gap;
    const startX = (1280 - totalW) / 2;
    const y = 200;

    for (let i = 0; i < 3; i++) {
      const x = startX + i * (cardW + gap);
      const btn = new Button({
        x, y, w: cardW, h: cardH,
        label: '', color: '#3498db',
        onClick: () => this._buy(i),
      });
      btn.slotIndex = i;
      this.buttons.push(btn);

      // 锁定按钮
      const lockBtn = new Button({
        x: x + cardW - 40, y: y + 8, w: 32, h: 32,
        label: '🔒', color: '#7f8c8d', fontSize: 14,
        onClick: () => this._toggleLock(i),
      });
      lockBtn.slotIndex = i;
      lockBtn.isLock = true;
      this.buttons.push(lockBtn);
    }

    // 刷新按钮
    this.buttons.push(new Button({
      x: 200, y: 620, w: 160, h: 50,
      label: '🔄 刷新', color: '#3498db', fontSize: 16,
      onClick: () => this._refreshShop(false),
    }));

    // 离店按钮
    this.buttons.push(new Button({
      x: 920, y: 620, w: 160, h: 50,
      label: '确认离店 →', color: '#27ae60', fontSize: 16,
      onClick: () => this._leaveShop(),
    }));

    // 返回主菜单按钮（中途退出）
    this.buttons.push(new Button({
      x: 20, y: 660, w: 160, h: 40,
      label: '← 返回主菜单', color: '#c0392b', fontSize: 14,
      onClick: () => this._exitToMainMenu(),
    }));
  }

  _buy(slotIndex) {
    const buff = this.shopSlots[slotIndex];
    if (!buff) return;
    const coinCfg = getCoinSystem();
    const price = coinCfg.buffPrice[buff.rarity];
    if ((this.profile?.coins ?? 0) < price) return;
    if (!this.profile) return;

    this.profile.coins -= price;
    if (this.run && typeof this.run.addBuff === 'function') this.run.addBuff(buff);
    this.shopSlots[slotIndex] = null;
    this.purchasedCount += 1;
    if (this.lockedIndex === slotIndex) this.lockedIndex = -1;
  }

  _toggleLock(slotIndex) {
    if (!this.shopSlots[slotIndex]) return;
    if (this.lockedIndex === slotIndex) {
      this.lockedIndex = -1;
    } else {
      this.lockedIndex = slotIndex;
    }
  }

  _leaveShop() {
    // 不再需要购买次数/金币门槛：任何时候可直接离店，避免玩家卡关
    // (原逻辑：至少买 1 张，或金币不足防卡死 → 现改为无条件放行)

    // 防御性检查：run 为空时直接回到主菜单，避免卡死
    if (!this.run || typeof this.run.saveProgress !== 'function') {
      console.warn('[BuffShopState] run 为空，无法推进流程，返回主菜单');
      this.done('main_menu');
      return;
    }

    this.run.saveProgress();

    // 从位面结算进入的重选商店：不推进关卡，直接进入战斗或继续重选
    if (this.fromPlaneResult) {
      // 还有重选次数 → 再次进入商店
      if (this.rerollRemaining > 1) {
        this.rerollRemaining -= 1;
        this._refreshShop(true);
        return;
      }
      // 重选次数用完 → 进入新位面第一关战斗
      this.run.rerollModifiers();
      const current = this.run.getCurrentStage();
      if (!current) { this.done('main_menu'); return; }
      this.done('battle', {
        stage: current.stage,
        plane: current.plane,
        profile: this.run.profile,
        levelSystem: this.levelSystem,
        runState: this.run.runState,
      });
      return;
    }

    // 推进到下一关
    const result = this.run.advanceToNextStage();
    if (result.type === 'plane_complete') {
      // 位面通关成就解锁
      this._unlockPlaneClearAchievements(result.plane?.id);
      this.done('plane_result', {
        plane: result.plane,
        profile: this.profile,
        levelSystem: this.levelSystem,
        runState: this.runState,
        run: this.run,
      });
    } else if (result.type === 'game_complete') {
      // 全通关：发放经验 + 清档（try-catch 保护，确保必定切到 game_over 避免卡死）
      try {
        this._grantRunExp();
        this._unlockPlaneClearAchievements(3);
        if (this.profile?.difficulty === 'inferno') {
          this.save?.unlockAchievement?.('inferno_clear');
        }
      } catch (e) {
        console.error('[BuffShopState] game_complete 结算异常：', e);
      } finally {
        this.save?.clearRunSave?.();
        this.setRun(null);
        this.done('game_over', { reason: 'victory', profile: this.profile });
      }
    } else {
      this.run.rerollModifiers();
      const current = this.run.getCurrentStage();
      if (!current) { this.done('main_menu'); return; }
      this.done('battle', {
        stage: current.stage,
        plane: current.plane,
        profile: this.run.profile,
        levelSystem: this.levelSystem,
        runState: this.run.runState,
      });
    }
  }

  /**
   * 位面通关成就解锁。
   * @param {number} planeId - 已完成的位面 ID（1/2/3）
   */
  _unlockPlaneClearAchievements(planeId) {
    if (!this.save || typeof this.save.unlockAchievement !== 'function') return;
    try {
      if (planeId === 1) this.save.unlockAchievement('plane1_clear');
      if (planeId === 2) this.save.unlockAchievement('plane2_clear');
      if (planeId === 3) this.save.unlockAchievement('plane3_clear');
    } catch (e) {
      console.warn('[BuffShopState] 成就解锁失败：', e);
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
   * 全通关时发放经验：基础值 × 通关位面数 × 难度倍率。
   */
  _grantRunExp() {
    if (!this.levelSystem) return;
    const diffMul = { easy: 1.0, normal: 1.5, hard: 2.0, nightmare: 3.0, inferno: 5.0 };
    const planeCount = (this.profile.planeIndex || 0) + 1;
    const baseExp = 100 * planeCount;
    const mul = diffMul[this.profile.difficulty] || 1.0;
    const totalExp = Math.round(baseExp * mul);
    this.levelSystem.grantExp(totalExp, `${this.profile.difficulty}_fullclear`);
  }

  _onMouseMove(e) {
    const { x, y } = screenToLogical(this.ctx.canvas, e);
    for (const b of this.buttons) b.onMouseMove(x, y);
  }

  _onMouseDown(e) {
    const { x, y } = screenToLogical(this.ctx.canvas, e);
    for (const b of this.buttons) b.onMouseDown(x, y);
  }

  _onMouseUp(e) {
    const { x, y } = screenToLogical(this.ctx.canvas, e);
    for (const b of this.buttons) b.onMouseUp(x, y);
  }

  render(ctx, w, h) {
    ctx.fillStyle = '#0a0d2a';
    ctx.fillRect(0, 0, w, h);

    drawTitle(ctx, '增益商店', w / 2, 30, { size: 32, color: '#f1c40f', glow: '#f1c40f' });
    const planeId = this.plane?.id ?? '?';
    const planeName = this.plane?.name ?? '未知位面';
    const coins = this.profile?.coins ?? 0;
    drawTitle(ctx, `位面 ${planeId} · ${planeName} · 金币 ${coins}`, w / 2, 80, { size: 18, color: '#aaa' });

    // 卡片
    for (const btn of this.buttons) {
      if (btn.slotIndex === undefined) continue;
      if (btn.isLock) {
        const locked = this.lockedIndex === btn.slotIndex;
        btn.color = locked ? '#f1c40f' : '#7f8c8d';
        btn.label = locked ? '🔓' : '🔒';
        btn.draw(ctx, this.t);
        continue;
      }

      const buff = this.shopSlots[btn.slotIndex];
      if (!buff) {
        drawPanel(ctx, btn.x, btn.y, btn.w, btn.h, {
          bg: 'rgba(20,25,45,0.5)',
          border: '#2a2a3a',
        });
        ctx.fillStyle = '#555';
        ctx.font = '16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('已购买', btn.x + btn.w / 2, btn.y + btn.h / 2);
        continue;
      }

      const rarityColor = RARITY_COLOR[buff.rarity];
      const canAfford = (this.profile?.coins ?? 0) >= getCoinSystem().buffPrice[buff.rarity];

      drawPanel(ctx, btn.x, btn.y, btn.w, btn.h, {
        bg: canAfford ? 'rgba(30,35,60,0.95)' : 'rgba(20,20,30,0.7)',
        border: btn._hover && canAfford ? rarityColor : rarityColor,
      });

      // 稀有度标签
      ctx.fillStyle = rarityColor;
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(RARITY_NAME[buff.rarity], btn.x + 16, btn.y + 24);

      // 价格
      ctx.fillStyle = '#f1c40f';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${getCoinSystem().buffPrice[buff.rarity]}💰`, btn.x + btn.w - 16, btn.y + 24);

      // 名称
      drawTitle(ctx, buff.name, btn.x + btn.w / 2, btn.y + 50, {
        size: 22, color: '#fff',
      });

      // 类别
      ctx.fillStyle = '#aaa';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      const categoryNames = {
        hp: '生命', shield: '护盾', atk: '攻击', spd: '速度',
        school: '流派专属', synergy: '羁绊', curse: '诅咒', debuff: '敌人减益',
        rogue: '冒险祝福', tank_exclusive: '🎖坦克专属',
      };
      ctx.fillText(categoryNames[buff.category] || buff.category, btn.x + btn.w / 2, btn.y + 82);

      // 描述
      ctx.fillStyle = '#ddd';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'left';
      this._wrapText(ctx, buff.desc, btn.x + 16, btn.y + 110, btn.w - 32, 18);

      // 已拥有数量
      const owned = (this.profile?.playerBuffs || []).find(b => b.id === buff.id);
      if (owned) {
        ctx.fillStyle = '#3498db';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`已拥有 ${owned.stacks}/5`, btn.x + 16, btn.y + btn.h - 20);
      }

      if (!canAfford) {
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(btn.x, btn.y, btn.w, btn.h);
        ctx.fillStyle = '#e74c3c';
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('金币不足', btn.x + btn.w / 2, btn.y + btn.h / 2);
      }
    }

    // 其他按钮
    const coinCfg = getCoinSystem();
    const refreshCost = coinCfg.refreshPrice?.[(this.plane?.id ?? 1) - 1] ?? 1;
    for (const btn of this.buttons) {
      if (btn.slotIndex !== undefined) continue;
      if (btn.label === '🔄 刷新' || btn.label?.startsWith('🔄 刷新')) {
        btn.disabled = (this.profile?.coins ?? 0) < refreshCost;
        btn.label = `🔄 刷新 (${refreshCost}💰)`;
      }
      if (btn.label?.includes('确认离店')) {
        // 离店无任何门槛：玩家任何时候都可直接离店（包括不购买、0金币），避免卡关
        btn.disabled = false;
      }
      btn.draw(ctx, this.t);
    }
  }

  _wrapText(ctx, text, x, y, maxW, lineH) {
    const chars = text.split('');
    let line = '';
    let curY = y;
    for (const ch of chars) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxW) {
        ctx.fillText(line, x, curY);
        line = ch;
        curY += lineH;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, x, curY);
  }
}

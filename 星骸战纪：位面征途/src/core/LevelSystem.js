/**
 * LevelSystem.js
 * -----------------------------------------------------------------------------
 * 跨局永久等级系统（100 级 · 每 10 级解锁 1 个开局 buff）。
 *
 * 对应设计文档 §2.6.3 等级系统 / §11 levelSystem 配置块。
 *
 * 核心公式（设计文档 v7 修正版，使用里程碑表 + 线性插值）：
 *   expRequiredForNextLevel(level) → 返回升到下一级所需经验
 *
 * 等级 buff 里程碑（§11 levelSystem.buffMilestones）：
 *   L10/20/30/40/50/60/70/80/90/100 各解锁一个永久开局 buff
 */

import { getLevelSystem } from './configLoader.js?v=20260817_06';

// 里程碑经验值表（设计文档 §2.6.3 / §11）
const MILESTONES = Object.freeze({
  1: 200, 10: 1200, 20: 3000, 30: 5200, 40: 8000,
  50: 11200, 60: 15000, 70: 19300, 80: 24000, 90: 29200, 100: 35400,
});

/**
 * 计算升到下一级所需经验值。
 * 设计文档 §2.6.3 修正版：使用里程碑表 + 线性插值。
 * @param {number} level - 当前等级（1-100）
 * @returns {number} 升到 level+1 所需经验
 */
export function expRequiredForNextLevel(level) {
  if (level >= 100) return Infinity;
  if (level < 1) level = 1;

  if (MILESTONES[level] !== undefined) return MILESTONES[level];

  // 找到 level 所在的里程碑区间
  const keys = Object.keys(MILESTONES).map(Number).sort((a, b) => a - b);
  let lower = 1, upper = 100;
  for (let i = 0; i < keys.length - 1; i++) {
    if (level > keys[i] && level < keys[i + 1]) {
      lower = keys[i];
      upper = keys[i + 1];
      break;
    }
  }
  const t = (level - lower) / (upper - lower);
  return Math.round(MILESTONES[lower] + (MILESTONES[upper] - MILESTONES[lower]) * t);
}

/**
 * 累计经验值表（用于校验/显示）。
 * @param {number} level
 * @returns {number} 从 Lv.1 升到 Lv.level 所需的总经验
 */
export function cumulativeExpForLevel(level) {
  if (level <= 1) return 0;
  let total = 0;
  for (let l = 1; l < level; l++) {
    total += expRequiredForNextLevel(l);
  }
  return total;
}

export class LevelSystem {
  constructor(save) {
    this.save = save;
    this.sys = getLevelSystem();
    this.data = this.save.loadLevel();
    this._normalize();
  }

  _normalize() {
    if (!this.data) this.data = { level: 1, exp: 0, totalExp: 0, history: {} };
    if (typeof this.data.level !== 'number') this.data.level = 1;
    if (typeof this.data.exp !== 'number') this.data.exp = 0;
    if (typeof this.data.totalExp !== 'number') this.data.totalExp = 0;
    if (!this.data.history) this.data.history = {};
  }

  get level()    { return Math.min(this.data.level, this.sys.levelMax); }
  get exp()      { return this.data.exp; }
  get totalExp() { return this.data.totalExp; }
  get levelMax() { return this.sys.levelMax; }

  /** 当前升级所需经验 */
  get expToNext() {
    if (this.level >= this.sys.levelMax) return 0;
    return expRequiredForNextLevel(this.level);
  }

  /** 升级进度（0-1） */
  get progress() {
    if (this.level >= this.sys.levelMax) return 1;
    return Math.min(1, this.exp / this.expToNext);
  }

  /**
   * 发放经验值，自动处理升级。
   * @param {number} amount - 经验值数量
   * @param {string} source - 来源（如 'easy_p1' / 'firstClear_normal'）
   * @returns {{ leveledUp: boolean, newLevel: number, unlockedBuffs: string[] }}
   */
  grantExp(amount, source) {
    if (this.level >= this.sys.levelMax) {
      this.data.totalExp += amount;
      this._recordHistory(source, amount);
      this._persist();
      return { leveledUp: false, newLevel: this.level, unlockedBuffs: [] };
    }

    this.data.exp += amount;
    this.data.totalExp += amount;
    this._recordHistory(source, amount);

    let leveledUp = false;
    const unlockedBuffs = [];

    while (this.level < this.sys.levelMax && this.data.exp >= this.expToNext) {
      this.data.exp -= this.expToNext;
      this.data.level += 1;
      leveledUp = true;
      const buff = this._getBuffAtLevel(this.data.level);
      if (buff) unlockedBuffs.push(buff.buffId);
    }

    this._persist();
    return { leveledUp, newLevel: this.level, unlockedBuffs };
  }

  _recordHistory(source, amount) {
    if (!source) return;
    if (!this.data.history[source]) this.data.history[source] = 0;
    this.data.history[source] += amount;
  }

  _getBuffAtLevel(level) {
    const list = this.sys.buffMilestones || [];
    return list.find(b => b.level === level) || null;
  }

  /** 获取所有已解锁的等级 buff（包括过去解锁的） */
  getUnlockedBuffs() {
    const list = this.sys.buffMilestones || [];
    return list.filter(b => b.level <= this.level);
  }

  /** 获取指定等级是否解锁了 buff */
  isBuffUnlocked(level) {
    return level <= this.level;
  }

  _persist() {
    this.save.saveLevel(this.data);
  }

  /** 仅用于测试：重置为 Lv.1 */
  _resetForTest() {
    this.data = { level: 1, exp: 0, totalExp: 0, history: {} };
    this._persist();
  }
}

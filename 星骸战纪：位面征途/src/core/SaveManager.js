/**
 * SaveManager.js
 * -----------------------------------------------------------------------------
 * 存档管理器：基于 localStorage 的存档/读档/删档。
 *
 * 对应设计文档 §12 存档系统：
 *   - localStorage key: `rogue_plane_save_v2`
 *   - 存档内容 = PlayerProfile 全量 + 时间戳
 *   - 存档时机：每关战斗前 / 每次拿增益后 / 每次位面结算后 / 失败扣血后
 *   - 真·Game Over（PilotHP ≤ 0 且名刀已用尽）→ 自动删档
 *
 * 同时管理账号等级存档（独立 key）和成就存档（独立 key）。
 */

import { getLevelSystem, getAchievement, getNameSaber } from './configLoader.js?v=20260817_06';

const SAVE_KEY = 'rogue_plane_save_v2';
const LEVEL_KEY = 'rogue_plane_account_level_v1';
const ACHIEVEMENT_KEY = 'rogue_plane_achievements_v1';

export class SaveManager {
  constructor() {
    this._memSave = null;
    this._memLevel = null;
    this._memAchievements = null;
  }

  // ============ 局内存档（run 进行中） ============

  loadSave() {
    if (this._memSave) return this._memSave;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      this._memSave = JSON.parse(raw);
      return this._memSave;
    } catch (err) {
      console.warn('[SaveManager] 读取存档失败：', err);
      return null;
    }
  }

  saveSave(profile) {
    const data = {
      profile,
      savedAt: Date.now(),
      version: 2,
    };
    this._memSave = data;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch (err) {
      console.warn('[SaveManager] 写入存档失败（可能空间不足）：', err);
    }
  }

  hasSave() {
    return this.loadSave() !== null;
  }

  deleteSave() {
    this._memSave = null;
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch (err) {
      console.warn('[SaveManager] 删除存档失败：', err);
    }
  }

  // ============ 账号等级存档（跨局永久） ============

  loadLevel() {
    if (this._memLevel) return this._memLevel;
    const sys = getLevelSystem();
    try {
      const raw = localStorage.getItem(LEVEL_KEY) || localStorage.getItem(sys.storageKey);
      if (!raw) return { level: 1, exp: 0, totalExp: 0, history: {} };
      this._memLevel = JSON.parse(raw);
      return this._memLevel;
    } catch (err) {
      console.warn('[SaveManager] 读取等级存档失败：', err);
      return { level: 1, exp: 0, totalExp: 0, history: {} };
    }
  }

  saveLevel(levelData) {
    this._memLevel = levelData;
    const sys = getLevelSystem();
    try {
      localStorage.setItem(sys.storageKey, JSON.stringify(levelData));
    } catch (err) {
      console.warn('[SaveManager] 写入等级存档失败：', err);
    }
  }

  // ============ 成就存档（跨局永久） ============

  loadAchievements() {
    if (this._memAchievements) return this._memAchievements;
    const sys = getAchievement();
    try {
      const raw = localStorage.getItem(ACHIEVEMENT_KEY) || localStorage.getItem(sys.storageKey);
      if (!raw) return { unlocked: [], stats: {} };
      this._memAchievements = JSON.parse(raw);
      return this._memAchievements;
    } catch (err) {
      console.warn('[SaveManager] 读取成就存档失败：', err);
      return { unlocked: [], stats: {} };
    }
  }

  saveAchievements(achData) {
    this._memAchievements = achData;
    const sys = getAchievement();
    try {
      localStorage.setItem(sys.storageKey, JSON.stringify(achData));
    } catch (err) {
      console.warn('[SaveManager] 写入成就存档失败：', err);
    }
  }

  /**
   * 解锁单个成就（如已解锁则无操作）。
   * @param {string} id - 成就 ID
   * @returns {boolean} 是否为新解锁（true=本次新解锁，false=已解锁过）
   */
  unlockAchievement(id) {
    if (!id) return false;
    const data = this.loadAchievements();
    if (!data.unlocked) data.unlocked = [];
    if (!data.stats) data.stats = {};
    if (data.unlocked.includes(id)) return false;
    data.unlocked.push(id);
    this.saveAchievements(data);
    return true;
  }

  // ============ 工具：清空所有局内存档（用于 Game Over）============

  clearRunSave() {
    this.deleteSave();
  }
}

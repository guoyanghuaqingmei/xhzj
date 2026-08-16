/**
 * ActionValueSystem.js
 * -----------------------------------------------------------------------------
 * 行动值系统（AV · Time Void）。
 *
 * 对应设计文档 §3.6：
 *   - AV_BASE = 10000
 *   - 初始 AV = AV_BASE / spd
 *   - 推进算法：找最小 AV → 全体推进 → AV 归零者行动 → 行动后重置 AV
 *   - 同时归零：优先级 主战坦克 > 辅助坦克 > 敌人（敌人内部按 spd 降序）
 *
 * 这是纯逻辑时钟（与真实时间解耦，§7.10.1 A5 铁则），
 * 加速模式只影响演出播放速度，不影响 AV 推进逻辑。
 */

import { getActionValue } from './configLoader.js?v=20260817_06';

// 角色类型：决定同时归零时的优先级
export const UnitType = Object.freeze({
  MAIN_TANK:   'main',
  SUPPORT_TANK:'support',
  ENEMY:       'enemy',
});

/**
 * AV 系统实例。维护所有单位的 AV 值，提供"获取下一个行动者"接口。
 */
export class ActionValueSystem {
  constructor() {
    this.cfg = getActionValue();
    this.AV_BASE = this.cfg.AV_BASE;
    this.units = []; // [{ id, type, spd, av, alive, ...userData }]
  }

  /**
   * 注册单位。
   * @param {Object} unit - { id, type, spd, alive, userData }
   * @param {number} avPush - 开局推条（AV+，让敌人晚出手），默认 0
   */
  register(unit, avPush = 0) {
    const av = this.AV_BASE / unit.spd + avPush;
    this.units.push({
      id: unit.id,
      type: unit.type,
      spd: unit.spd,
      av,
      alive: unit.alive !== false,
      userData: unit.userData || {},
    });
    console.log(`[AV] register: id=${unit.id} type=${unit.type} spd=${unit.spd} 初始AV=${av.toFixed(2)} (AV_BASE(${this.AV_BASE})/spd + avPush(${avPush})) alive=${unit.alive !== false}`);
  }

  /**
   * [DEBUG] 返回 AV 快照（所有单位 id/type/spd/av/alive），供日志打印。
   */
  debugSnapshot() {
    return this.units.map(u => ({
      id: u.id,
      type: u.type,
      spd: u.spd,
      av: Number(u.av.toFixed(2)),
      alive: u.alive,
      turn: (this.AV_BASE / u.spd).toFixed(2),
    }));
  }

  /**
   * 获取下一个行动者（不修改状态）。
   * 同时归零时按优先级排序。
   * @returns {Object|null} 单位对象，或 null（无存活单位）
   */
  peekNext() {
    const alive = this.units.filter(u => u.alive);
    if (alive.length === 0) return null;

    // 找最小 AV
    let minAv = Infinity;
    for (const u of alive) {
      if (u.av < minAv) minAv = u.av;
    }

    // 同时归零的多个单位按优先级排序
    const zeroAv = alive.filter(u => u.av <= minAv + 1e-6);
    zeroAv.sort((a, b) => {
      // 优先级：main > support > enemy
      const pa = this._priority(a.type);
      const pb = this._priority(b.type);
      if (pa !== pb) return pa - pb;
      // 同类型敌人按 spd 降序
      if (a.type === UnitType.ENEMY && b.type === UnitType.ENEMY) {
        return b.spd - a.spd;
      }
      return 0;
    });

    return zeroAv[0];
  }

  /**
   * 推进 AV，让下一个单位行动。
   * @returns {Object|null} 行动者
   */
  advance() {
    const next = this.peekNext();
    if (!next) {
      console.log(`[AV] advance: 无存活单位，返回 null`);
      return null;
    }

    // 全体推进
    const minAv = next.av;
    console.log(`[AV] advance: 推进行动者 id=${next.id} type=${next.type} 全体减 AV=${minAv.toFixed(2)}`);
    for (const u of this.units) {
      if (u.alive) {
        const prevAv = u.av;
        u.av -= minAv;
        if (u.id === next.id || Math.abs(u.av) < 0.01) {
          console.log(`[AV]   - ${u.id}(${u.type}) AV ${prevAv.toFixed(2)} → ${u.av.toFixed(2)} ${u.id === next.id ? '(行动者)' : Math.abs(u.av) < 0.01 ? '(同时归零)' : ''}`);
        }
      }
    }

    // 行动者 AV 归零，行动后重置
    next.av = this.AV_BASE / next.spd;
    console.log(`[AV]   行动者重置 AV → ${next.av.toFixed(2)} (=AV_BASE(${this.AV_BASE})/spd(${next.spd}))`);
    return next;
  }

  /**
   * 推条（delay）：目标 AV += X（延后出手）。
   * §7.9.1：AV 无上限。
   */
  delay(unitId, amount) {
    const u = this.units.find(x => x.id === unitId);
    if (u) {
      const prev = u.av;
      u.av += amount;
      console.log(`[AV] delay(${unitId}): AV ${prev.toFixed(2)} → ${u.av.toFixed(2)} (延后 ${amount.toFixed(2)})`);
    } else {
      console.warn(`[AV] delay(${unitId}): 找不到单位`);
    }
  }

  /**
   * 拉条（advance）：目标 AV -= X（提前出手）。
   * §7.9.1：AV 下限 0。
   */
  advanceAv(unitId, amount) {
    const u = this.units.find(x => x.id === unitId);
    if (u) {
      const prev = u.av;
      u.av = Math.max(0, u.av - amount);
      console.log(`[AV] advanceAv(${unitId}): AV ${prev.toFixed(2)} → ${u.av.toFixed(2)} (提前 ${amount.toFixed(2)})`);
    } else {
      console.warn(`[AV] advanceAv(${unitId}): 找不到单位`);
    }
  }

  /**
   * 重置单位的 AV（用于 spd 变化、Boss 管切换等）。
   */
  reset(unitId, newSpd = null) {
    const u = this.units.find(x => x.id === unitId);
    if (u) {
      if (newSpd) u.spd = newSpd;
      const oldAv = u.av;
      u.av = this.AV_BASE / u.spd;
      console.log(`[AV] reset(${unitId}): oldAV=${oldAv.toFixed(2)} → newAV=${u.av.toFixed(2)} spd=${u.spd}${newSpd?' (spd 变更)':''}`);
    }
  }

  /**
   * 标记单位死亡/复活。
   */
  setAlive(unitId, alive) {
    const u = this.units.find(x => x.id === unitId);
    if (u) {
      u.alive = alive;
      console.log(`[AV] setAlive(${unitId}, ${alive})`);
    }
  }

  /**
   * 获取接下来 N 个行动者（用于行动序列条 UI）。
   * 模拟推进，不修改真实状态。
   * @param {number} count
   * @returns {Array} 单位数组
   */
  peekQueue(count = 6) {
    const snapshot = this.units.map(u => ({ ...u }));
    const result = [];
    for (let i = 0; i < count; i++) {
      const alive = snapshot.filter(u => u.alive);
      if (alive.length === 0) break;
      let minAv = Infinity;
      for (const u of alive) if (u.av < minAv) minAv = u.av;
      const zeroAv = alive.filter(u => u.av <= minAv + 1e-6);
      zeroAv.sort((a, b) => {
        const pa = this._priority(a.type);
        const pb = this._priority(b.type);
        if (pa !== pb) return pa - pb;
        if (a.type === UnitType.ENEMY && b.type === UnitType.ENEMY) return b.spd - a.spd;
        return 0;
      });
      const next = zeroAv[0];
      result.push({ ...next });
      for (const u of snapshot) if (u.alive) u.av -= minAv;
      next.av = this.AV_BASE / next.spd;
    }
    const line = result.map((r, i) => `#${i+1}:${r.id}[${r.type}]`).join(', ');
    console.log(`[AV] peekQueue(${count}) → ${line}`);
    return result;
  }

  _priority(type) {
    const priority = this.cfg.tieBreakPriority || ['main', 'support', 'enemy'];
    return priority.indexOf(type);
  }
}

/**
 * 工具：根据 spd 计算 AV。
 */
export function calcAvFromSpd(spd, avBase = 10000) {
  return avBase / spd;
}

/**
 * EnemyScaler.js
 * -----------------------------------------------------------------------------
 * 敌人难度缩放与修饰器系统。
 *
 * 对应设计文档：
 *   - §4.3.1 位面缩放系数（planeScaling）
 *   - §4.3.2 难度缩放系数（difficultyScaling，v7 新增第二层）
 *   - §2.5.2 难度修饰器（6 种 buff 式修饰器，随机抽取应用）
 *   - §6.2 敌人减益应用（商店购买的 debuff buff）
 *
 * 总缩放公式（§4.3.2 v7）：
 *   最终数值 = enemiesBase × planeScaling × difficultyScaling ×（难度修饰器叠加结果）
 *
 * Boss 的 enemiesBase 已是每位面最终值（§4.3.5），跳过 planeScaling，仅乘 difficultyScaling。
 */

import { getPlaneScaling, getDifficulty, getEnemiesBase } from './configLoader.js?v=20260817_06';
import { Rng } from '../utils/utils.js?v=20260817_06';

/**
 * 主缩放函数。
 * @param {Object} enemyBase - 敌人原始数据（来自 enemies.json）
 * @param {number} plane - 位面（1/2/3）
 * @param {string} difficulty - 难度 key（easy/normal/hard/nightmare/inferno）
 * @param {number} [stageIndex=0] - 当前关卡在位面中的 0 基索引（stage 1 → 0, stage 8 → 7）
 * @returns {Object} 缩放后的敌人实例（含最终 baseStats）
 *
 * 缩放规则（v8.2 方案B：压缩数值跨度，解决 easy 秒杀/inferno 过慢）：
 *   Boss HP = base.hp × 20 × 5^(plane-1) × difficultyScaling
 *   普通敌人 HP = base.hp × 1.3^stageIndex × 5^(plane-1) × difficultyScaling
 *   所有敌人 ATK = base.atk × 1.1^stageIndex × 1.2^(plane-1) × difficultyScaling × 2.5
 *   韧性/SPD 保持原 planeScaling（仅杂兵/精英）
 */
export function scaleEnemy(enemyBase, plane, difficulty, stageIndex) {
  const planeScaling = getPlaneScaling();
  const diffCfg = getDifficulty();
  const diffLevel = diffCfg.levels[difficulty];
  const p = plane - 1;
  const sIdx = Math.max(0, stageIndex || 0);

  const d = {
    hp: diffLevel.hpScaling,
    atk: diffLevel.atkScaling,
    toughness: diffLevel.toughnessScaling ?? 1.0,
  };

  // 方案B：位面缩放（每过一个位面：HP ×5，ATK ×1.2）——从×10压缩到×5，解决位面3 HP亿级问题
  const planeHPMul  = Math.pow(5, p);
  const planeATKMul = Math.pow(1.2, p);

  // 关卡缩放（每过一关：HP +30% 仅普通敌人，ATK +10% 所有敌人）
  const stageHPMul  = Math.pow(1.3, sIdx);
  const stageATKMul = Math.pow(1.1, sIdx);

  const base = enemyBase.baseStats;
  let scaled;

  if (enemyBase.isBoss) {
    // 方案B：Boss 基础血量 ×20（从×100压缩），位面 HP ×5，ATK 享关卡/位面加成
    // 韧性：Boss 基础韧性已按位面分级，仅叠加 difficulty toughnessScaling（easy→inferno：0.85→2.20）
    // SPD 不加缩放
    scaled = {
      ...base,
      hp:  Math.round(base.hp * 20 * planeHPMul * d.hp),
      atk: Math.round(base.atk * stageATKMul * planeATKMul * d.atk * 2.5),
      toughness: Math.round(base.toughness * d.toughness),
      spd: base.spd,
    };
  } else {
    // 杂兵/精英：HP 享关卡(+30%/关)和位面(×5/位面)加成，ATK 同 Boss
    // 韧性 v8.3：先乘 planeScaling.toughnessMultiplier(1.0/1.5/2.5)，再乘 difficulty toughnessScaling(0.85→2.20)
    // SPD 只乘 planeScaling（保留位面节奏基准）
    scaled = {
      ...base,
      hp:        Math.round(base.hp * stageHPMul * planeHPMul * d.hp),
      atk:       Math.round(base.atk * stageATKMul * planeATKMul * d.atk * 2.5),
      toughness: Math.round(base.toughness * planeScaling.toughnessMultiplier[p] * d.toughness),
      spd:       Math.round(base.spd * planeScaling.spdMultiplier[p]),
    };
  }

  return {
    ...enemyBase,
    baseStats: scaled,
  };
}

/**
 * 应用难度修饰器到敌人实例。
 * §2.5.2：根据难度等级抽取 N 个修饰器（enemyModifierCount），叠加到 EnemyStats。
 *
 * @param {Object} enemyInstance - 已 scaleEnemy 的敌人实例
 * @param {Array} modifierIds - 修饰器 ID 数组（来自难度配置）
 * @returns {Object} 应用修饰器后的敌人实例
 */
export function applyEnemyModifiers(enemyInstance, modifierIds) {
  if (!modifierIds || modifierIds.length === 0) return enemyInstance;

  const diffCfg = getDifficulty();
  const pool = diffCfg.enemyModifierPool || {};
  const stats = { ...enemyInstance.baseStats };

  for (const id of modifierIds) {
    const m = pool[id];
    if (!m) continue;
    // target 形如 'enemy.atk' → 'atk'
    const field = m.target.startsWith('enemy.') ? m.target.slice(6) : m.target;
    if (!(field in stats)) continue;

    if (m.mode === 'add') {
      stats[field] = (stats[field] || 0) + m.value;
    } else if (m.mode === 'mul') {
      stats[field] = (stats[field] || 0) * m.value;
    }
  }

  return {
    ...enemyInstance,
    baseStats: stats,
  };
}

/**
 * 应用玩家购买的敌人减益 buff。
 * §6.2：战斗开始时（onEnter），遍历 playerBuffs 中 target='enemy' 的 buff，
 * 按 enemyModifierMode 叠加到本场所有敌人的 EnemyStats 上（先 add 后 mul）。
 *
 * @param {Object} enemyInstance - 已 scaleEnemy + applyEnemyModifiers 的敌人实例
 * @param {Array} debuffBuffs - 玩家购买的敌人减益 buff 数组
 * @returns {Object} 应用减益后的敌人实例
 */
export function applyEnemyDebuffs(enemyInstance, debuffBuffs) {
  if (!debuffBuffs || debuffBuffs.length === 0) return enemyInstance;

  const stats = { ...enemyInstance.baseStats };

  // 先 add 后 mul
  const addBuffs = debuffBuffs.filter(b => b.enemyModifierMode !== 'mul');
  const mulBuffs = debuffBuffs.filter(b => b.enemyModifierMode === 'mul');

  for (const b of addBuffs) {
    if (!b.enemyModifiers) continue;
    for (const [field, value] of Object.entries(b.enemyModifiers)) {
      if (field in stats) stats[field] = (stats[field] || 0) + value * (b.stacks || 1);
    }
  }

  for (const b of mulBuffs) {
    if (!b.enemyModifiers) continue;
    for (const [field, value] of Object.entries(b.enemyModifiers)) {
      if (field in stats) stats[field] = (stats[field] || 0) * Math.pow(value, b.stacks || 1);
    }
  }

  return {
    ...enemyInstance,
    baseStats: stats,
  };
}

/**
 * 抽取难度修饰器 ID。
 * §2.5.2：根据难度等级抽取 N 个不重复修饰器。
 *
 * @param {string} difficulty - 难度 key
 * @param {Rng} rng - 随机数生成器
 * @returns {Array} 修饰器 ID 数组
 */
export function rollEnemyModifiers(difficulty, rng) {
  const diffCfg = getDifficulty();
  const diffLevel = diffCfg?.levels?.[difficulty];
  if (!diffLevel) return [];
  const count = diffLevel.enemyModifierCount || 0;
  if (count <= 0) return [];

  const pool = Object.keys(diffCfg.enemyModifierPool || {});
  if (pool.length === 0) return [];

  // 不重复抽取
  const shuffled = rng.shuffle(pool);
  return shuffled.slice(0, Math.min(count, pool.length));
}

/**
 * 抽取玩家减益修饰器 ID（高难度时玩家会被上减益）。
 * §2.5.2：根据难度等级抽取 N 个玩家减益修饰器。
 *
 * @param {string} difficulty - 难度 key
 * @param {Rng} rng - 随机数生成器
 * @returns {Array} 修饰器 ID 数组
 */
export function rollPlayerModifiers(difficulty, rng) {
  const diffCfg = getDifficulty();
  const diffLevel = diffCfg?.levels?.[difficulty];
  if (!diffLevel) return [];
  const count = diffLevel.playerModifierCount || 0;
  if (count <= 0) return [];

  const pool = Object.keys(diffCfg.playerModifierPool || {});
  if (pool.length === 0) return [];

  const shuffled = rng.shuffle(pool);
  return shuffled.slice(0, Math.min(count, pool.length));
}

/**
 * 从玩家 buff 列表中提取敌人减益 buff。
 */
export function extractEnemyDebuffBuffs(playerBuffs) {
  if (!playerBuffs) return [];
  return playerBuffs.filter(b => b.target === 'enemy');
}

/**
 * 完整流程：把一个敌人原始数据实例化为本场战斗的最终敌人。
 * 顺序：scaleEnemy → applyEnemyModifiers → applyEnemyDebuffs
 *
 * @param {Object} enemyBase - 敌人原始数据（来自 enemies.json）
 * @param {number} plane - 位面
 * @param {string} difficulty - 难度
 * @param {Array} enemyModifierIds - 难度修饰器 ID
 * @param {Array} debuffBuffs - 玩家购买的敌人减益 buff
 * @param {number} [stageIndex=0] - 当前关卡 0 基索引
 * @returns {Object} 最终敌人实例
 */
export function instantiateEnemy(enemyBase, plane, difficulty, enemyModifierIds, debuffBuffs, stageIndex) {
  let inst = scaleEnemy(enemyBase, plane, difficulty, stageIndex);
  inst = applyEnemyModifiers(inst, enemyModifierIds);
  inst = applyEnemyDebuffs(inst, debuffBuffs);
  return inst;
}

/**
 * PlayerProfile.js
 * -----------------------------------------------------------------------------
 * 玩家档案 & 局内玩家属性模型。
 *
 * 对应设计文档：
 *   - PlayerProfile：§2.3 / §7.7（局外长期状态：PilotHP / 金币 / buff / 进度）
 *   - PlayerStats：§6.5（局内共用池基础值，由 buff/等级/难度修饰器叠加）
 *
 * 叠加顺序（§2.6.3 / §7.9.2 ⑦）：
 *   基础白值 → 等级 buff（add/mul）→ 难度修饰器（减益）→ 商店 buff（最后增益）
 */

import { getBalance, getCoinSystem, getDifficulty, getLevelSystem, getNameSaber, getPilotHp } from './configLoader.js?v=20260817_06';

// ============ PlayerStats：局内共用池基础值 ============

export function createDefaultPlayerStats() {
  const bal = getBalance();
  return {
    maxBattleHp:          bal.battleBaseMaxHp,       // 150
    atk:                  bal.playerBaseAtk,         // 20
    spd:                  bal.playerBaseSpd,         // 100
    critRate:             bal.critRateBase,          // 0.1
    critDmg:              bal.critDmgBase,           // 1.5
    breakPower:           0,
    dotPower:             0,
    dotStackCap:          bal.dotStackCap,           // 200
    dotTransferRatio:     bal.dotTransferRatio,     // 24（毒爆基础倍率，配合每层毒+10%）
    healPower:            0,
    healFlatBonus:        0,                          // 辅助坦克额外固定回血（基础400）
    shieldPower:          0,
    shieldMax:            bal.battleBaseMaxHp * 0.5, // 默认 75
    hpRegenPerTurn:       0,
    dotReceiveBonus:      0,
    // 等级开局 buff 专用字段
    shieldBonus:          0,
    spStartBonus:         0,
    energyStartBonus:     0,
    toughnessBreakBonus:  1.0,
    dotDetonateRatio:     0,     // 毒爆终结技额外引爆比例（基础10%，加成则 +数值）
    dotStackPerSkillHit:  0,     // 普攻/战技命中时额外叠本流派 dot 层数（苔寐专属）
    // 肉鸽扩展字段
    lifestealRatio:       0,     // 吸血比例（攻击伤害的百分比回血）
    critLifestealRatio:   0,     // 暴击吸血比例
    damageReduction:      0,     // 百分比减伤
    damageFlatReduce:     0,     // 固定减伤
    counterChance:        0,     // 反击概率
    counterRatio:         0.5,   // 反击伤害倍率（占受到伤害的比例）
    dotOnHitStacks:       0,     // 普攻额外附毒层数（无属性 dot）
    healOnKill:            0,     // 击杀回血固定值
    energyOnCrit:         0,     // 暴击时额外回能量
    spOnHit:              0,     // 受击时回 SP
    spCostReduce:         0,     // 战技 SP 消耗减少（最低0）
    reviveCharges:        0,     // 复活次数（坦克死亡时回到一定血量）
    reviveHpRatio:        0.30,  // 复活时回血比例
    thornsRatio:          0,     // 反伤比例（已有 hp_thorns 但未生效，统一字段）
    extraActionChance:    0,     // 行动后额外行动概率
    comboChance:          0,     // 普攻后追加普攻概率
    aoeDamageBonus:       0,     // AOE技能伤害加成
    dualUltBonusRatio:    0,     // 双坦终结技连发加成
    extraEnergyOnBreak:   0,     // 击破时额外回能量
    extendStunTurns:      0,     // 击破后眩晕延长回合
    dotGainDouble:        false, // DoT获取翻倍
    dotGainTriple:        false, // DoT获取三倍（优先级高于 double）
    disableHeal:          false, // 禁疗
    // flags
    healOverflowToShield: bal.healOverflowToShield,
    shieldOverMaxAllowed: false,
    shieldReflect:        false,
    bossPhaseExtraAP:     0,
    critScreenShake:      true,
  };
}

/**
 * 应用等级 buff 到 PlayerStats（叠加层级 1：基础白值之上）。
 * 等级 buff 来自 §11 levelSystem.buffMilestones。
 */
export function applyLevelBuffs(stats, levelSystem) {
  if (!levelSystem) return stats;
  const buffs = levelSystem.getUnlockedBuffs();
  for (const b of buffs) {
    if (b.type === 'add') {
      stats[b.field] = (stats[b.field] || 0) + b.value;
    } else if (b.type === 'mul') {
      stats[b.field] = (stats[b.field] || 0) * b.value;
    } else if (b.type === 'override') {
      // override 类型如 nameSaber.chargesPerRun，不在 stats 上处理
    }
  }
  return stats;
}

/**
 * 应用难度修饰器到 PlayerStats（叠加层级 2：等级 buff 之上）。
 * 难度修饰器来自 §11 difficulty.playerModifierPool。
 */
export function applyDifficultyModifiers(stats, difficultyKey, modifierIds) {
  if (!modifierIds || modifierIds.length === 0) return stats;
  const diff = getDifficulty();
  const pool = diff.playerModifierPool || {};
  for (const id of modifierIds) {
    const m = pool[id];
    if (!m) continue;
    applyModifier(stats, m.target, m.mode, m.value);
  }
  return stats;
}

/**
 * 应用商店 buff 到 PlayerStats（叠加层级 3：最后增益）。
 * 商店 buff 来自 §6 buffs.json（target='player'）。
 */
export function applyShopBuffs(stats, buffs) {
  if (!buffs || buffs.length === 0) return stats;
  for (const b of buffs) {
    if (b.target !== 'player') continue;
    if (b.modifiers) {
      for (const [field, value] of Object.entries(b.modifiers)) {
        applyModifier(stats, field, b.modifierMode || 'add', value);
      }
    }
    // 处理自定义数值字段（_xxx 形式直接累加到对应 stats 字段）
    const customNumMap = {
      _thornsRatio:         'thornsRatio',
      _extraActionChance:   'extraActionChance',
      _comboChance:         'comboChance',
      _aoeBonusRatio:       'aoeDamageBonus',
      _dualUltBonusRatio:   'dualUltBonusRatio',
      _extraEnergyOnBreak: 'extraEnergyOnBreak',
      _extendStunTurns:    'extendStunTurns',
      _spCostReduce:       'spCostReduce',
      _counterChance:      'counterChance',
      _counterRatio:       'counterRatio',
      _lifestealRatio:      'lifestealRatio',
      _critLifestealRatio:  'critLifestealRatio',
      _damageReduction:     'damageReduction',
      _damageFlatReduce:    'damageFlatReduce',
      _dotOnHitStacks:     'dotOnHitStacks',
      _healOnKill:          'healOnKill',
      _energyOnCrit:       'energyOnCrit',
      _spOnHit:            'spOnHit',
      _reviveCharges:      'reviveCharges',
      _reviveHpRatio:      'reviveHpRatio',
      _healFlatBonus:      'healFlatBonus',
    };
    for (const [k, statsField] of Object.entries(customNumMap)) {
      if (typeof b[k] === 'number') {
        if (statsField === 'reviveHpRatio' || statsField === 'counterRatio') {
          // 这俩是 ratio，覆盖式（取最大避免被0覆盖）
          stats[statsField] = Math.max(stats[statsField] || 0, b[k]);
        } else {
          stats[statsField] = (stats[statsField] || 0) + b[k];
        }
      }
    }
    // 处理 flags
    if (b.flags && b.flags.length > 0) {
      for (const f of b.flags) {
        if (f === 'heal_overflow_to_shield') stats.healOverflowToShield = true;
        else if (f === 'shield_over_max_allowed') stats.shieldOverMaxAllowed = true;
        else if (f === 'shield_reflect') stats.shieldReflect = true;
        else if (f === 'thorns') { /* 已由 _thornsRatio 处理数值 */ }
        else if (f === 'extra_action_chance') { /* 已由 _extraActionChance 处理 */ }
        else if (f === 'combo_chance') { /* 已由 _comboChance 处理 */ }
        else if (f === 'aoe_damage_bonus') { /* 已由 _aoeBonusRatio 处理 */ }
        else if (f === 'extend_stun') { /* 已由 _extendStunTurns 处理 */ }
        else if (f === 'extra_energy_on_break') { /* 已由 _extraEnergyOnBreak 处理 */ }
        else if (f === 'sp_cost_reduce') { /* 已由 _spCostReduce 处理 */ }
        else if (f === 'dot_gain_double') stats.dotGainDouble = true;
        else if (f === 'disable_heal') stats.disableHeal = true;
        else if (f === 'shield_reflect_stack') stats.shieldReflectStack = true;
        else if (f === 'refill_hp_on_pickup') stats._refillHpOnPickup = true;
      }
    }
    // 处理自定义布尔属性：_dotGainTriple（腐血之约 DoT 获取 ×3）
    if (b._dotGainTriple === true) {
      stats.dotGainTriple = true;
    }
  }
  return stats;
}

function applyModifier(stats, target, mode, value) {
  // target 形如 'player.atk' → 'atk'
  const field = target.startsWith('player.') ? target.slice(7) : target;
  if (!(field in stats)) {
    // 未知字段，忽略（防错）
    return;
  }
  if (mode === 'add') {
    stats[field] = (stats[field] || 0) + value;
  } else if (mode === 'mul') {
    stats[field] = (stats[field] || 0) * value;
  }
}

// ============ PlayerProfile：局外长期状态 ============

export function createPlayerProfile(difficultyKey, levelSystem) {
  const diff = getDifficulty();
  const level = levelSystem ? levelSystem.level : 1;
  const pilotHpCfg = getPilotHp();
  const coinCfg = getCoinSystem();
  const nameSaberCfg = getNameSaber();

  const diffLevel = diff.levels[difficultyKey] || diff.levels[diff.default];
  const startPilotHp = diffLevel.pilotHpStart;

  // L100 解锁名刀 +1 充能
  let nameSaberMax = nameSaberCfg.chargesPerRun;
  if (level >= 100) nameSaberMax = 2;

  return {
    // 难度
    difficulty: difficultyKey,

    // 驾驶员生命（局外血条）
    pilotHp: startPilotHp,
    pilotHpMax: pilotHpCfg.max,

    // 名刀保命
    nameSaberTriggered: 0,
    nameSaberMaxCharges: nameSaberMax,

    // 金币
    coins: coinCfg.initial,

    // 连胜/连败
    winStreak: 0,
    loseStreak: 0,
    prevLoseStreak: 0,

    // 坦克选择
    mainTankId: null,
    supportTankId: null,

    // 商店 buff（已购入）
    playerBuffs: [], // 数组：[{ ...buffData, stacks: 1 }]

    // 进度
    planeIndex: 0,       // 当前位面（0/1/2）
    stageIndex: 0,       // 当前关卡（0-7）
    totalClearedStages: 0,

    // 局内战斗状态（每场战斗重置）
    battleState: null,

    // 时间戳
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

/**
 * 计算当前 PlayerProfile 对应的 PlayerStats（用于战斗开始时初始化）。
 * 按 §2.6.3 叠加顺序：基础 → 等级 buff → 难度修饰器 → 商店 buff
 */
export function computePlayerStats(profile, levelSystem, difficultyModifierIds) {
  let stats = createDefaultPlayerStats();
  applyLevelBuffs(stats, levelSystem);
  applyDifficultyModifiers(stats, profile.difficulty, difficultyModifierIds);
  applyShopBuffs(stats, profile.playerBuffs);
  return stats;
}

// ============ 资源约束（边界规则） ============

export function clampPilotHp(hp, max = 100) { return Math.max(0, Math.min(hp, max)); }
export function clampCoins(coins, max = 99) { return Math.max(0, Math.min(coins, max)); }
export function clampSp(sp, max = 5) { return Math.max(0, Math.min(sp, max)); }
export function clampEnergy(energy, max = 60) { return Math.max(0, Math.min(energy, max)); }

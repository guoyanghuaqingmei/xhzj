/**
 * DamageEngine.js
 * -----------------------------------------------------------------------------
 * 伤害与治疗结算引擎。纯函数实现，不维护状态。
 *
 * 对应设计文档 §7.2 伤害公式：
 *   - 直伤（烬羽/雷音普攻段/终结技直伤段）
 *   - 击破（雷音战技/终结技削韧段）
 *   - 持续伤害（苔寐：叠层 + 敌人行动前结算）
 *   - 毒爆（DoT 击杀转移）
 *   - 治疗（露珀）
 *   - 护盾（晶垣）
 *
 * 所有公式严格按设计文档实现，包含边界处理（§7.9）。
 */

import { clamp } from '../utils/utils.js?v=20260817_06';

// ============ 直伤 ============

/**
 * 计算直伤。
 * @param {Object} source - 攻击者（玩家坦克实例，含 atk/critRate/critDmg/flags）
 * @param {Object} target - 目标（敌人实例，含 isBroken/breakDef/weakness/resist/breakResist）
 * @param {Object} skill - 技能数据（damageMul/flags）
 * @param {Object} rng - 随机数生成器
 * @returns {{ damage, crit, weakFactor, breakBonus }}
 */
export function calcDirectDamage(source, target, skill, rng) {
  // 暴击判定
  const mustCrit = skill.flags && skill.flags.includes('must_crit');
  const critHit = mustCrit || rng.chance(source.critRate || 0);

  // 基础伤害
  let base = (source.atk || 0) * (skill.damageMul || 0);
  const critMul = critHit ? (source.critDmg || 1.5) : 1;
  if (critHit) base *= critMul;

  // 坦克伤害倍率：来自 BattleState._createTankInstance（位面加成 + Boss 关加成，可叠加）
  const tankDamageMul = source.damageMul || 1.0;
  base *= tankDamageMul;

  // 弱点/抗性
  const school = source.school;
  let weakFactor = 1.0;
  if (target.weakness && target.weakness.includes(school)) weakFactor = 1.3;
  else if (target.resist && target.resist.includes(school)) weakFactor = 0.6;

  // 直伤不享受破韧加成（破韧加成仅对击破伤害生效）
  const damage = Math.round(base * weakFactor);

  console.log(`[Damage][Direct] 直伤公式：atk(${source.atk||0}) × damageMul(${skill.damageMul||0}) ${critHit?`× critMul(${critMul.toFixed(2)})`:""} × tankDamageMul(${tankDamageMul}) × weakFactor(${weakFactor}) = ${damage}（${critHit?'暴击':'普通'} mustCrit=${mustCrit||false}）`);

  return { damage, crit: critHit, weakFactor, breakBonus: 1.0 };
}

// ============ 击破 ============

/**
 * 计算削韧值。
 * @param {Object} source - 攻击者（含 breakPower/school）
 * @param {Object} target - 目标（含 weakness/resist/breakResist）
 * @param {Object} skill - 技能数据（breakMul/flags）
 * @returns {{ toughReduce, willBreak, weakFactor }}
 */
export function calcBreakDamage(source, target, skill, rng) {
  if (!skill.breakMul || skill.breakMul <= 0) {
    return { toughReduce: 0, willBreak: false, weakFactor: 1.0 };
  }

  const school = source.school;
  let weakFactor = 1.0;
  if (target.weakness && target.weakness.includes(school)) weakFactor = 1.5;
  else if (target.resist && target.resist.includes(school)) weakFactor = 0.5;

  // breakResist：敌人 Break 抗性（0=正常，0.2=抗性+20% 即削韧 -20%）
  const breakResist = target.breakResist || 0;

  // §7.2 公式：toughReduce = breakPower × breakMul × weakFactor × (1 - breakResist)
  let toughReduce = (source.breakPower || 0) * skill.breakMul * weakFactor * (1 - breakResist);

  // 等级 buff：toughnessBreakBonus（mul，默认 1.0；L80=×1.2）
  const breakBonusMul = source.toughnessBreakBonus || 1.0;
  if (source.toughnessBreakBonus) {
    toughReduce *= source.toughnessBreakBonus;
  }

  toughReduce = Math.round(toughReduce);
  const willBreak = !target.isBroken && (target.toughness - toughReduce <= 0);

  console.log(`[Damage][Break] 削韧公式：breakPower(${source.breakPower||0}) × breakMul(${skill.breakMul}) × weakFactor(${weakFactor}) × (1-breakResist(${breakResist})) × breakBonusMul(${breakBonusMul}) = ${toughReduce}；韧性 ${target.toughness}→${Math.max(0, target.toughness - toughReduce)} willBreak=${willBreak}（已破韧=${target.isBroken}）`);

  return { toughReduce, willBreak, weakFactor };
}

/**
 * 计算触发 Break 时的额外伤害。
 * §7.2：breakDmg = round(totalToughnessDealt × breakDef × weakFactor × playerBonus)
 * v8.6：击破伤害也吃爆伤加成——传入 source 与 rng 时进行暴击判定，暴击则 × critDmg。
 * @param {number} totalToughnessDealt - 敌人原有的总韧性值（被打空前的）
 * @param {Object} target - 目标（breakDef/weakness/resist）
 * @param {string} school - 攻击者流派
 * @param {number} [playerBonus=1.0] - 玩家端破韧奖励加成（toughnessBreakBonus，默认1.0）
 * @param {Object} [source=null] - 攻击者（含 critRate/critDmg），用于暴击判定
 * @param {Object} [rng=null] - 随机数生成器（需提供 chance(rate)）
 * @returns {{ damage, crit }}
 */
export function calcBreakBonusDamage(totalToughnessDealt, target, school, playerBonus = 1.0, source = null, rng = null) {
  let weakFactor = 1.0;
  if (target.weakness && target.weakness.includes(school)) weakFactor = 1.3;
  else if (target.resist && target.resist.includes(school)) weakFactor = 0.6;
  const breakDef = target.breakDef || 1.5;
  let dmg = totalToughnessDealt * breakDef * weakFactor * playerBonus;
  let crit = false;
  if (source && rng && typeof rng.chance === 'function' && (source.critRate || 0) > 0) {
    crit = rng.chance(source.critRate);
    if (crit) dmg *= (source.critDmg || 1.5);
  }
  dmg = Math.round(dmg);
  console.log(`[Damage][BreakBonus] 破韧额外伤害：totalToughnessDealt(${totalToughnessDealt}) × breakDef(${breakDef}) × weakFactor(${weakFactor}) × playerBonus(${playerBonus})${crit ? ` × critDmg(${source.critDmg})` : ''} = ${dmg}${crit ? ' (暴击!)' : ''}`);
  return { damage: dmg, crit };
}

// ============ 击破攻击伤害（独立伤害类型） ============

/**
 * 计算击破攻击伤害。
 * 击破坦克在敌人已破韧时造成的独立伤害类型，基于 breakPower 而非 atk。
 * v8.6：击破伤害也吃爆伤加成——传入 rng 时进行暴击判定，暴击则 × critDmg。
 *
 * @param {Object} source - 攻击者（含 breakPower/atk/damageMul/school/critRate/critDmg）
 * @param {Object} target - 目标（含 isBroken/weakness/resist）
 * @param {Object} skill - 技能数据（breakDmgMul）
 * @param {Object} [rng=null] - 随机数生成器（需提供 chance(rate)）
 * @returns {{ damage, crit }}
 */
export function calcBreakAttackDamage(source, target, skill, rng = null) {
  // 基础击破伤害 = breakPower × breakDmgMul
  let base = (source.breakPower || 0) * (skill.breakDmgMul || 0);
  const atkBonus = 1 + (source.atk || 0) * 0.05;
  // atk 加成（每点 atk +5% 击破伤害）
  base *= atkBonus;
  // 坦克伤害倍率（位面/Boss 加成）
  const tankDamageMul = source.damageMul || 1.0;
  base *= tankDamageMul;
  // 弱点/抗性
  const school = source.school;
  let weakFactor = 1.0;
  if (target.weakness && target.weakness.includes(school)) weakFactor = 1.3;
  else if (target.resist && target.resist.includes(school)) weakFactor = 0.6;
  // 破韧期间击破伤害额外加成
  const brokenBonus = target.isBroken ? 1.5 : 1.0;
  let dmg = base * weakFactor * brokenBonus;
  // 暴击判定：击破伤害同样享受爆伤加成
  let crit = false;
  if (rng && typeof rng.chance === 'function' && (source.critRate || 0) > 0) {
    crit = rng.chance(source.critRate);
    if (crit) dmg *= (source.critDmg || 1.5);
  }
  dmg = Math.round(dmg);

  console.log(`[Damage][BreakAtk] 击破攻击伤害：breakPower(${source.breakPower||0}) × breakDmgMul(${skill.breakDmgMul||0}) × atkBonus(${atkBonus.toFixed(2)}=1+${source.atk||0}×5%) × tankDamageMul(${tankDamageMul}) × weakFactor(${weakFactor}) × brokenBonus(${brokenBonus},isBroken=${target.isBroken})${crit ? ` × critDmg(${source.critDmg})` : ''} = ${dmg}${crit ? ' (暴击!)' : ''}`);

  return { damage: dmg, crit };
}

// ============ 持续伤害（DoT） ============

/**
 * 计算敌人行动前的 DoT 结算伤害。
 * §7.2 公式：totalDot = sum(stack.count × dotPower × (1 + atk × 0.01) × (1 + dotReceiveBonus))
 * 每层衰减 dotDecayPerAction=1
 *
 * @param {Object} target - 敌人（含 dotStacks/dotReceiveBonus/maxHp）
 * @param {Object} source - 攻击者（含 atk/dotPower/dotDecayPerAction）
 * @param {boolean} instantSettle - 是否立即结算（不衰减，苔寐终结技）
 * @returns {{ damage, decayedStacks, killedByDot, remainingStacks }}
 */
export function calcDotDamage(target, source, instantSettle = false) {
  if (!target.dotStacks || target.dotStacks.length === 0) {
    return { damage: 0, decayedStacks: 0, killedByDot: false, remainingStacks: 0 };
  }

  const dotPower = source.dotPower || 0;
  const atk = source.atk || 0;
  const dotReceiveBonus = target.dotReceiveBonus || 0;
  const dotDecay = instantSettle ? 0 : (source.dotDecayPerAction || 1);

  // 计算目标身上累计 DoT 层数（用于每层毒增加 10% 毒爆伤害加成，可叠加）
  let totalStacks = 0;
  for (const stack of target.dotStacks) {
    totalStacks += (stack.count || 0);
  }
  const perStackBonus = 1 + totalStacks * 0.10; // 每层毒 +10%（可叠加）

  let totalDot = 0;
  let remainingStacks = 0;

  for (const stack of target.dotStacks) {
    const count = stack.count || 0;
    if (count <= 0) continue;
    const perLine = count * dotPower * (1 + atk * 0.01) * (1 + dotReceiveBonus) * perStackBonus;
    totalDot += perLine;
    console.log(`[Damage][DoT]   stack school=${stack.school} count=${count}：${count} × dotPower(${dotPower}) × (1+atk(${atk})×1%) × (1+dotReceiveBonus(${dotReceiveBonus})) × perStackBonus(${perStackBonus.toFixed(2)}) = ${perLine.toFixed(1)}`);

    if (!instantSettle) {
      // 衰减
      stack.count = Math.max(0, stack.count - dotDecay);
    }
    remainingStacks += stack.count;
  }

  const damage = Math.round(totalDot);
  const killedByDot = target.hp - damage <= 0;

  console.log(`[Damage][DoT] DoT结算汇总：totalStacks=${totalStacks} instantSettle=${instantSettle} dotDecay=${dotDecay} → damage=${damage} target.hp=${target.hp} killedByDot=${killedByDot} 衰减后remainingStacks=${remainingStacks}`);

  return { damage, decayedStacks: instantSettle ? 0 : dotDecay, killedByDot, remainingStacks };
}

/**
 * 毒爆（DoT 击杀转移）。
 * §2.2.3：被 DoT 击杀的敌人，剩余层数 × dotPower × dotTransferRatio 转移到下一个敌人。
 * 额外加成：每有一层毒，毒爆倍率提升 10%（可叠加）。
 *
 * @param {Object} deadTarget - 被 DoT 击杀的敌人
 * @param {Object} source - 攻击者（含 dotPower/dotTransferRatio）
 * @returns {{ transferDamage, remainingStacks }}
 */
export function calcDotTransfer(deadTarget, source) {
  if (!deadTarget.dotStacks || deadTarget.dotStacks.length === 0) {
    console.log(`[Damage][DoT-Transfer] 跳过毒爆：无 dotStacks`);
    return { transferDamage: 0, remainingStacks: 0 };
  }
  const dotPower = source.dotPower || 0;
  const transferRatio = source.dotTransferRatio || 24;
  // 位面加成：每过一个位面 +150%（位面1=1，位面2=2.5，位面3=4，累加可叠加）
  const planeDetonateMul = source.planeDetonateMul || 1;
  let remainingStacks = 0;
  for (const stack of deadTarget.dotStacks) {
    remainingStacks += (stack.count || 0);
  }
  // 每层毒额外加成 10%（可叠加）
  const perStackBonus = 1 + remainingStacks * 0.10;
  const transferDamage = Math.round(remainingStacks * dotPower * transferRatio * perStackBonus * planeDetonateMul);
  console.log(`[Damage][DoT-Transfer] 毒爆转移：remainingStacks(${remainingStacks}) × dotPower(${dotPower}) × transferRatio(${transferRatio}) × perStackBonus(${perStackBonus.toFixed(2)}=1+${remainingStacks}×10%) × planeDetonateMul(${planeDetonateMul}) = ${transferDamage}`);
  return { transferDamage, remainingStacks };
}

// ============ 治疗 ============

/**
 * 计算治疗量。
 * §7.2 公式：heal = round(maxBattleHp × healRatio × (1 + healPowerBonus))
 *
 * @param {number} maxBattleHp - 局内共用 HP 上限
 * @param {number} healRatio - 治疗百分比（技能 healRatio）
 * @param {number} healPowerBonus - 治疗加成（PlayerStats.healPower）
 * @returns {number}
 */
export function calcHeal(maxBattleHp, healRatio, healPowerBonus = 0) {
  return Math.round(maxBattleHp * healRatio * (1 + healPowerBonus));
}

/**
 * 应用治疗，处理溢出转护盾。
 * §7.9.1：BattleHP 上限 = maxBattleHp，溢出由 healOverflowToShield 标志位决定。
 *
 * @param {Object} state - { currentHp, shield, maxBattleHp, shieldMax, shieldOverMaxAllowed, healOverflowToShield }
 * @param {number} heal - 治疗量
 * @returns {{ hpDelta, shieldDelta, overflow }}
 */
export function applyHeal(state, heal) {
  const { currentHp, maxBattleHp } = state;
  const newHp = currentHp + heal;
  let hpDelta, shieldDelta = 0, overflow = 0;

  if (newHp > maxBattleHp) {
    overflow = newHp - maxBattleHp;
    hpDelta = maxBattleHp - currentHp;
    if (state.healOverflowToShield) {
      // 溢出转护盾
      const shieldAdd = overflow;
      if (state.shieldOverMaxAllowed) {
        shieldDelta = shieldAdd;
      } else {
        const newShield = state.shield + shieldAdd;
        const clampedShield = Math.min(newShield, state.shieldMax);
        shieldDelta = clampedShield - state.shield;
      }
    }
  } else {
    hpDelta = heal;
  }

  return { hpDelta, shieldDelta, overflow };
}

// ============ 护盾 ============

/**
 * 计算护盾增加量。
 * §7.2 公式：shieldAdd = round(maxBattleHp × shieldRatio × (1 + shieldPowerBonus))
 *
 * @param {number} maxBattleHp
 * @param {number} shieldRatio
 * @param {number} shieldPowerBonus
 * @returns {number}
 */
export function calcShield(maxBattleHp, shieldRatio, shieldPowerBonus = 0) {
  return Math.round(maxBattleHp * shieldRatio * (1 + shieldPowerBonus));
}

/**
 * 应用护盾增加，处理上限。
 * §7.9.1：shieldMax 上限，shieldOverMaxAllowed 允许破上限。
 *
 * @param {Object} state - { shield, shieldMax, shieldOverMaxAllowed }
 * @param {number} shieldAdd
 * @returns {{ delta, final }}
 */
export function applyShield(state, shieldAdd) {
  const newShield = state.shield + shieldAdd;
  const final = state.shieldOverMaxAllowed ? newShield : Math.min(newShield, state.shieldMax);
  return { delta: final - state.shield, final };
}

// ============ 受击 ============

/**
 * 应用伤害到目标：先扣护盾，扣光后再扣 HP。
 * §7.9.1：护盾下限 0，HP 下限 0（HP ≤ 0 判败）。
 *
 * @param {Object} state - { currentHp, shield }
 * @param {number} damage
 * @returns {{ hpDelta, shieldDelta, defeated }}
 */
export function applyDamage(state, damage) {
  if (damage <= 0) return { hpDelta: 0, shieldDelta: 0, defeated: false };

  let remaining = damage;
  let shieldDelta = 0;
  let hpDelta = 0;

  if (state.shield > 0) {
    const shieldAbsorb = Math.min(state.shield, remaining);
    shieldDelta = -shieldAbsorb;
    remaining -= shieldAbsorb;
  }

  if (remaining > 0) {
    hpDelta = -Math.min(state.currentHp, remaining);
  }

  const defeated = state.currentHp + hpDelta <= 0;
  return { hpDelta, shieldDelta, defeated };
}

// ============ 敌人 HP 回复 ============

/**
 * 计算敌人回血量。
 * §7.9.2 ⑧：HP = min(HP + floor(maxHp × hpRegenPerTurn), maxHp)
 *
 * @param {number} currentHp
 * @param {number} maxHp
 * @param {number} hpRegenPerTurn
 * @returns {{ heal, newHp }}
 */
export function calcEnemyRegen(currentHp, maxHp, hpRegenPerTurn) {
  if (!hpRegenPerTurn || hpRegenPerTurn <= 0) return { heal: 0, newHp: currentHp };
  const heal = Math.floor(maxHp * hpRegenPerTurn);
  const newHp = Math.min(currentHp + heal, maxHp);
  return { heal: newHp - currentHp, newHp };
}

// ============ 失败扣血公式 ============

/**
 * 计算战斗失败扣 PilotHP 量。
 * §2.3.3 公式：penalty = clamp(round(K_base × K_plane × R), MIN, MAX)
 *
 * @param {string} stageType - 'normal' | 'advanced' | 'elite' | 'boss'
 * @param {number} planeIndex - 0/1/2（位面索引）
 * @param {number} R - 敌人剩余血量加权平均比例（0-1）
 * @param {Object} cfg - pilotHp 配置块
 * @returns {number}
 */
export function calcFailPenalty(stageType, planeIndex, R, cfg) {
  const K_base = stageType === 'boss' ? cfg.failBasePenalty.boss
               : (stageType === 'elite' || stageType === 'advanced') ? cfg.failBasePenalty.advanced
               : cfg.failBasePenalty.normal;
  const K_plane = cfg.failPlaneMultiplier[planeIndex] || 1;
  const raw = Math.round(K_base * K_plane * R);
  return clamp(raw, cfg.failMinPenalty, cfg.failMaxPenalty);
}

/**
 * 计算超时失败的 R 值（敌人剩余血量加权平均）。
 * @param {Array} enemies - 敌人数组
 * @returns {number} R ∈ [0, 1]
 */
export function calcRemainingHpRatio(enemies) {
  if (!enemies || enemies.length === 0) return 0;
  let totalCurrent = 0, totalMax = 0;
  for (const e of enemies) {
    totalCurrent += Math.max(0, e.hp);
    totalMax += Math.max(1, e.maxHp || e.baseStats?.hp || 1);
  }
  if (totalMax <= 0) return 0;
  return clamp(totalCurrent / totalMax, 0, 1);
}

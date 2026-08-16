/**
 * AutoBattleAI.js
 * -----------------------------------------------------------------------------
 * 自动战斗 AI。对应设计文档 §7.10.2。
 *
 * 策略表（按坦克流派）：
 *   - 直伤（烬羽）：普攻/战技→最低 HP 敌人；终结技→当前 HP 最高敌人
 *   - 击破（雷音）：普攻/战技→韧性最高敌人；终结技→韧性最接近 0 的敌人
 *   - 持续（苔寐）：普攻/战技→HP 最高敌人；终结技→HP 最高敌人
 *   - 治疗（露珀）：BattleHP < 50% → 治疗；否则普攻
 *   - 护盾（晶垣）：护盾耗尽或下回合大招 → 上盾；否则普攻
 *
 * 通用规则：
 *   1. SP=0 时强制普攻
 *   2. 终结技能量满即放（不囤大）
 *   3. 目标已死亡 → 重选下一个有效目标
 */

import { getSkillPoint } from './configLoader.js?v=20260817_06';

export class AutoBattleAI {
  decide(battle) {
    if (!battle.currentActor) return null;
    const tankSlot = battle.currentActor.type === 'main' ? 'main' : 'support';
    const tank = tankSlot === 'main' ? battle.mainTank : battle.supportTank;

    // 终结技优先（能量满即放）
    if (tank.energy >= tank.energyMax) {
      const target = this.selectUltimateTarget(battle, tankSlot);
      if (target) {
        return { tankSlot, skillType: 'ultimate', targetId: target.uid };
      }
    }

    // 辅助坦克特殊逻辑
    if (tank.role === 'support') {
      return this._decideSupport(battle, tankSlot, tank);
    }

    // 主战坦克：按流派策略
    return this._decideDamage(battle, tankSlot, tank);
  }

  _decideDamage(battle, tankSlot, tank) {
    const sp = battle.sp;
    const spCfg = getSkillPoint();

    // 战技优先（SP 够）
    let useSkill = sp >= spCfg.skillCost;
    let skillType = useSkill ? 'skill' : 'basic';

    // 冷却检查
    if (useSkill && tank.skill.cooldown > 0) {
      const cd = tank.cooldowns?.['skill'] || 0;
      if (cd > 0) {
        useSkill = false;
        skillType = 'basic';
      }
    }

    // 选目标
    const target = this.selectDamageTarget(battle, tank.school);
    if (!target) return null;
    return { tankSlot, skillType, targetId: target.uid };
  }

  _decideSupport(battle, tankSlot, tank) {
    const sp = battle.sp;
    const spCfg = getSkillPoint();

    if (tank.school === 'heal') {
      // BattleHP < 50% → 治疗
      if (battle.battleHp / battle.maxBattleHp < 0.5 && sp >= spCfg.skillCost) {
        return { tankSlot, skillType: 'skill', targetId: 'ally' };
      }
    } else if (tank.school === 'shield') {
      // 护盾耗尽 → 上盾
      if (battle.shield <= 0 && sp >= spCfg.skillCost) {
        return { tankSlot, skillType: 'skill', targetId: 'ally' };
      }
    }

    // 默认普攻（最低 HP 敌人）
    const target = this.selectDamageTarget(battle, 'direct');
    if (!target) return null;
    return { tankSlot, skillType: 'basic', targetId: target.uid };
  }

  /**
   * 选择普攻/战技目标。
   * @param {string} school - 坦克流派
   */
  selectDamageTarget(battle, school) {
    const alive = battle.enemies.filter(e => e.alive);
    if (alive.length === 0) return null;

    switch (school) {
      case 'direct':
        // 最低 HP 敌人（优先收割）
        return alive.reduce((min, e) => e.hp < min.hp ? e : min, alive[0]);
      case 'break':
        // 韧性最高敌人
        return alive.reduce((max, e) => e.toughness > max.toughness ? e : max, alive[0]);
      case 'dot':
        // HP 最高敌人
        return alive.reduce((max, e) => e.hp > max.hp ? e : max, alive[0]);
      default:
        return alive[0];
    }
  }

  /**
   * 选择终结技目标。
   */
  selectUltimateTarget(battle, tankSlot) {
    const tank = tankSlot === 'main' ? battle.mainTank : battle.supportTank;
    const alive = battle.enemies.filter(e => e.alive);
    if (alive.length === 0) return null;

    if (tank.school === 'direct') {
      // 当前 HP 最高敌人
      return alive.reduce((max, e) => e.hp > max.hp ? e : max, alive[0]);
    } else if (tank.school === 'break') {
      // 韧性最接近 0 的敌人
      return alive.reduce((min, e) => e.toughness < min.toughness ? e : min, alive[0]);
    } else if (tank.school === 'dot') {
      // HP 最高敌人
      return alive.reduce((max, e) => e.hp > max.hp ? e : max, alive[0]);
    } else if (tank.school === 'heal') {
      // 立即放（不选敌人目标，目标=友方）
      return { uid: 'ally' };
    } else if (tank.school === 'shield') {
      return { uid: 'ally' };
    }
    return alive[0];
  }
}

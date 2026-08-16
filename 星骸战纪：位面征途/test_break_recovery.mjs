/**
 * 独立单元测试：验证雷音破韧后敌人韧条恢复逻辑
 *
 * 测试目标：
 *   1. 破韧触发时 isBroken=true、stunTurns=1、toughness=0
 *   2. 敌人下次行动：stunTurns>0 → 跳过行动（眩晕）
 *   3. 敌人再次行动：stunTurns=0 且 isBroken=true → 韧条恢复，isBroken=false
 *   4. 韧条恢复后可再次被削韧、再次破韧（形成完整循环）
 *
 * 运行：node test_break_recovery.mjs
 */

// ============ 模拟敌人状态 ============
function createEnemy(name, maxToughness) {
  return {
    uid: `enemy_${name}`,
    name,
    hp: 10000,
    maxHp: 10000,
    toughness: maxToughness,
    maxToughness,
    isBroken: false,
    stunTurns: 0,
    alive: true,
  };
}

// ============ 模拟雷音坦克 ============
const leiyin = {
  name: '雷音',
  school: 'break',
  atk: 18,
  breakPower: 50,
  damageMul: 1.0,
};

// 模拟雷音普攻：低直伤 + 削韧 ×1.5，破韧后击破伤害 ×20.0
const leiyinBasic = {
  name: '电光刺',
  type: 'basic',
  damageMul: 12.0,
  breakMul: 1.5,
  breakDmgMul: 20.0,
  dotStackAdd: 0,
  healRatio: 0,
  shieldRatio: 0,
};

// ============ 模拟 DamageEngine.calcBreakDamage 关键逻辑 ============
function calcBreakDamage(source, target, skill) {
  if (!skill.breakMul || skill.breakMul <= 0) {
    return { toughReduce: 0, willBreak: false, weakFactor: 1.0 };
  }
  // 简化：忽略 weakFactor、breakResist、toughnessBreakBonus
  let toughReduce = (source.breakPower || 0) * skill.breakMul * 1.0 * (1 - 0);
  toughReduce = Math.round(toughReduce);
  const willBreak = !target.isBroken && (target.toughness - toughReduce <= 0);
  return { toughReduce, willBreak, weakFactor: 1.0 };
}

// ============ 模拟 BattleState._applySkillEffect 破韧段关键逻辑 ============
function applySkillBreak(tank, target, skill) {
  const log = [];
  if (skill.breakMul > 0) {
    const breakResult = calcBreakDamage(tank, target, skill);
    const prevTough = target.toughness;
    target.toughness -= breakResult.toughReduce;
    log.push(`[Break] 削韧：${prevTough}→${target.toughness} toughReduce=${breakResult.toughReduce} willBreak=${breakResult.willBreak}`);

    if (breakResult.willBreak) {
      target.isBroken = true;
      target.stunTurns = 1; // +extendStunTurns 默认 0
      log.push(`[Break] ⚡ 破韧触发！isBroken=true, stunTurns=1, toughness=${target.toughness}`);
    }
  }
  return log;
}

// ============ 模拟 BattleState._preActionEnemy 关键逻辑（含修复后的韧条恢复） ============
function preActionEnemy(enemy) {
  const log = [];
  if (!enemy || !enemy.alive) {
    log.push('[Enemy] 敌人已死，跳过');
    return { skip: true, log };
  }

  // Break 检查：眩晕中跳过行动
  if (enemy.stunTurns > 0) {
    log.push(`[Enemy] ${enemy.name} 被破韧眩晕！stunTurns=${enemy.stunTurns}→${enemy.stunTurns - 1}，跳过行动`);
    enemy.stunTurns -= 1;
    return { skip: true, log };
  }

  // ★修复点：眩晕结束后敌人恢复韧性，重置 isBroken
  if (enemy.isBroken) {
    const prevTough = enemy.toughness;
    enemy.toughness = enemy.maxToughness;
    enemy.isBroken = false;
    log.push(`[Toughness-Recover] ${enemy.name} 眩晕结束行动前恢复韧性：toughness ${prevTough}→${enemy.toughness}/${enemy.maxToughness} isBroken=true→false`);
  }

  log.push(`[Enemy] ${enemy.name} 进入行动 韧性=${enemy.toughness}/${enemy.maxToughness} isBroken=${enemy.isBroken}`);
  return { skip: false, log };
}

// ============ 测试场景 ============
function runTest() {
  console.log('=== 雷音破韧后敌人韧条恢复测试 ===\n');

  // 场景：敌人韧性 75，雷音 breakPower=50, breakMul=1.5 → toughReduce=75 一次破韧
  const enemy = createEnemy('mobA', 75);
  console.log(`初始状态：${enemy.name} HP=${enemy.hp} 韧性=${enemy.toughness}/${enemy.maxToughness} isBroken=${enemy.isBroken} stunTurns=${enemy.stunTurns}\n`);

  // === 步骤1：雷音普攻破韧 ===
  console.log('--- 步骤1：雷音普攻（应一次破韧） ---');
  const logs1 = applySkillBreak(leiyin, enemy, leiyinBasic);
  logs1.forEach(l => console.log(l));

  const pass1 = enemy.isBroken === true && enemy.stunTurns === 1 && enemy.toughness === 0;
  console.log(`\n验证① 破韧设置：isBroken=${enemy.isBroken}(期望true) stunTurns=${enemy.stunTurns}(期望1) toughness=${enemy.toughness}(期望0) → ${pass1 ? '✅ PASS' : '❌ FAIL'}\n`);

  // === 步骤2：敌人下次行动 → 眩晕跳过 ===
  console.log('--- 步骤2：敌人行动（应眩晕跳过） ---');
  const r2 = preActionEnemy(enemy);
  r2.log.forEach(l => console.log(l));

  const pass2 = r2.skip === true && enemy.stunTurns === 0 && enemy.isBroken === true;
  console.log(`\n验证② 眩晕跳过：skip=${r2.skip}(期望true) stunTurns=${enemy.stunTurns}(期望0，已扣减) isBroken=${enemy.isBroken}(期望true，未恢复) → ${pass2 ? '✅ PASS' : '❌ FAIL'}\n`);

  // === 步骤3：敌人再次行动 → 韧条恢复 ===
  console.log('--- 步骤3：敌人再次行动（应恢复韧条） ---');
  const r3 = preActionEnemy(enemy);
  r3.log.forEach(l => console.log(l));

  const pass3 = r3.skip === false && enemy.isBroken === false && enemy.toughness === enemy.maxToughness;
  console.log(`\n验证③ 韧条恢复：skip=${r3.skip}(期望false) isBroken=${enemy.isBroken}(期望false) toughness=${enemy.toughness}(期望${enemy.maxToughness}) → ${pass3 ? '✅ PASS' : '❌ FAIL'}\n`);

  // === 步骤4：再次破韧，验证循环 ===
  console.log('--- 步骤4：雷音再次普攻（应能再次破韧） ---');
  const logs4 = applySkillBreak(leiyin, enemy, leiyinBasic);
  logs4.forEach(l => console.log(l));

  const pass4 = enemy.isBroken === true && enemy.stunTurns === 1;
  console.log(`\n验证④ 二次破韧：isBroken=${enemy.isBroken}(期望true) stunTurns=${enemy.stunTurns}(期望1) → ${pass4 ? '✅ PASS' : '❌ FAIL'}\n`);

  // === 步骤5：再走一遍恢复循环 ===
  console.log('--- 步骤5：再走一遍恢复循环 ---');
  const r5a = preActionEnemy(enemy);
  r5a.log.forEach(l => console.log(l));
  const r5b = preActionEnemy(enemy);
  r5b.log.forEach(l => console.log(l));

  const pass5 = enemy.isBroken === false && enemy.toughness === enemy.maxToughness;
  console.log(`\n验证⑤ 第二次恢复：isBroken=${enemy.isBroken}(期望false) toughness=${enemy.toughness}(期望${enemy.maxToughness}) → ${pass5 ? '✅ PASS' : '❌ FAIL'}\n`);

  // === 总体结果 ===
  const allPass = pass1 && pass2 && pass3 && pass4 && pass5;
  console.log('========================================');
  console.log(`总体结果：${allPass ? '✅ 全部通过' : '❌ 存在失败'}`);
  console.log('========================================');
  process.exit(allPass ? 0 : 1);
}

runTest();

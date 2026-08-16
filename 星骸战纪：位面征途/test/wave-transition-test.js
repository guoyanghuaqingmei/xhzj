/**
 * 波次切换自动化测试脚本
 * -----------------------------------------------------------------------------
 * 使用方法：
 *   1. 进入任意战斗（选关卡 → 选坦克 → 战斗开始）
 *   2. 按 F12 打开控制台
 *   3. 粘贴本文件全部内容并回车
 *   4. 查看测试结果
 *
 * 测试覆盖的波次切换路径：
 *   T1: _finishAction 普攻/战技清空波次 → WAVE_TRANSITION
 *   T2: _finishUltimate 终结技清空波次（从 WAITING_INPUT 插队）→ WAVE_TRANSITION
 *   T3: _finishUltimate 终结技清空最后一波 → VICTORY
 *   T4: _finishUltimate 未清空波次 → 恢复 _savedPhase
 *   T5: _advanceToNextActor AV 返回空 → WAVE_TRANSITION
 *   T6: 波次切换时 ultimateQueue 被清空
 *   T7: _finishWaveTransition 正确生成新波次敌人
 *   T8: 连续多波次切换（3 波完整流程）
 */
(async function testWaveTransitions() {
  const GAME = window.__GAME__;
  if (!GAME) { console.error('❌ 找不到 window.__GAME__'); return; }
  const battle = GAME.current || GAME.gameObj?.current;
  if (!battle || battle.constructor?.name !== 'BattleState') {
    console.error('❌ 请先进入战斗状态再运行测试（当前状态：' + (GAME.state || GAME.gameObj?.stateName) + '）');
    return;
  }

  // ---- 工具函数 ----
  const P = {
    intro: 'intro', waiting_input: 'waiting_input', enemy_thinking: 'enemy_thinking',
    action_playing: 'action_playing', ultimate_playing: 'ultimate_playing',
    boss_phase_break: 'boss_phase_break', wave_transition: 'wave_transition',
    victory: 'victory', defeat: 'defeat', timeout: 'timeout', game_over: 'game_over',
  };

  let passed = 0, failed = 0;
  function assert(cond, name, detail) {
    if (cond) { console.log(`  ✅ ${name}`); passed++; }
    else { console.error(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); failed++; }
  }

  // 保存原始状态
  const orig = {
    waves: battle.waves,
    enemies: JSON.parse(JSON.stringify(battle.enemies)),
    phase: battle.phase,
    phaseTimer: battle.phaseTimer,
    av: battle.av,
    currentWaveIndex: battle.currentWaveIndex,
    mainTank: { ...battle.mainTank },
    supportTank: { ...battle.supportTank },
    ultimateQueue: battle.ultimateQueue,
    _savedPhase: battle._savedPhase,
    currentAnimation: battle.currentAnimation,
    currentActor: battle.currentActor,
    actionCount: battle.actionCount,
  };

  // 构造测试用 3 波次数据
  function makeTestWaves() {
    return [
      { enemies: [{ ref: 'mobA' }, { ref: 'mobA' }] },
      { enemies: [{ ref: 'mobA' }] },
      { enemies: [{ ref: 'mobA' }, { ref: 'mobA' }] },
    ];
  }

  // 设置当前波次：生成敌人并重建 AV
  function setupWave(waveIndex) {
    battle.waves = makeTestWaves();
    battle.currentWaveIndex = waveIndex;
    battle._spawnWave(waveIndex);
    // 敌人设为低血量
    for (const e of battle.enemies) {
      e.hp = 10; e.maxHp = 10; e.alive = true; e.isBroken = false; e.toughness = 0; e.maxToughness = 0;
    }
    // 重建 AV
    const AV = battle.av.constructor;
    battle.av = new AV();
    battle.av.register({ id: 'main', type: 'main', spd: 100, alive: true });
    battle.av.register({ id: 'support', type: 'support', spd: 100, alive: true });
    for (const e of battle.enemies) {
      battle.av.register({ id: e.uid, type: 'enemy', spd: 100, alive: true });
    }
    // 坦克确保存活
    battle.mainTank.alive = true; battle.mainTank.hp = 9999;
    battle.supportTank.alive = true; battle.supportTank.hp = 9999;
    battle.ultimateQueue = [];
    battle.currentAnimation = null;
    battle.phaseTimer = 0;
  }

  // 击杀所有当前波次敌人
  function killAllEnemies() {
    for (const e of battle.enemies) {
      e.alive = false; e.hp = 0;
      battle.av.setAlive(e.uid, false);
    }
  }

  console.log('🧪 波次切换测试开始（共 8 项）');
  console.log('========================================');

  // ---- T1: _finishAction 普攻清空波次 ----
  console.log('\n[T1] _finishAction 普攻/战技清空波次');
  setupWave(0);
  battle.phase = P.action_playing;
  killAllEnemies();
  battle._finishAction();
  assert(battle.phase === P.wave_transition, '→ WAVE_TRANSITION', `phase=${battle.phase}`);
  assert(battle.currentWaveIndex === 1, 'currentWaveIndex 0→1', `idx=${battle.currentWaveIndex}`);

  // ---- T2: _finishUltimate 终结技清空波次（从 WAITING_INPUT）----
  console.log('\n[T2] _finishUltimate 终结技清空波次（从 WAITING_INPUT 插队）');
  setupWave(0);
  battle._savedPhase = P.waiting_input;
  battle.phase = P.ultimate_playing;
  killAllEnemies();
  battle._finishUltimate();
  assert(battle.phase === P.wave_transition, '→ WAVE_TRANSITION（非 WAITING_INPUT 卡死）', `phase=${battle.phase}`);
  assert(battle.currentWaveIndex === 1, 'currentWaveIndex 0→1', `idx=${battle.currentWaveIndex}`);

  // ---- T3: _finishUltimate 清空最后一波 → 胜利 ----
  console.log('\n[T3] _finishUltimate 终结技清空最后一波 → 胜利');
  setupWave(2);
  battle._savedPhase = P.waiting_input;
  battle.phase = P.ultimate_playing;
  killAllEnemies();
  battle._finishUltimate();
  assert(battle.phase === P.victory, '→ VICTORY', `phase=${battle.phase}`);

  // ---- T4: _finishUltimate 未清空波次 → 恢复 _savedPhase ----
  console.log('\n[T4] _finishUltimate 未清空波次 → 恢复 _savedPhase');
  setupWave(0);
  battle._savedPhase = P.waiting_input;
  battle.phase = P.ultimate_playing;
  // 不击杀敌人
  battle._finishUltimate();
  assert(battle.phase === P.waiting_input, '→ 恢复 WAITING_INPUT', `phase=${battle.phase}`);

  // ---- T5: _advanceToNextActor AV 返回空 → 波次切换 ----
  console.log('\n[T5] _advanceToNextActor AV 返回空 → 波次切换');
  setupWave(0);
  battle.phase = P.action_playing;
  killAllEnemies();
  battle._advanceToNextActor();
  assert(battle.phase === P.wave_transition, '→ WAVE_TRANSITION', `phase=${battle.phase}`);

  // ---- T6: 波次切换时 ultimateQueue 清空 ----
  console.log('\n[T6] 波次切换时 ultimateQueue 被清空');
  setupWave(0);
  battle.ultimateQueue = [
    { tank: battle.mainTank, skill: { type: 'ultimate' }, targetId: 'fake' },
    { tank: battle.supportTank, skill: { type: 'ultimate' }, targetId: 'fake2' },
  ];
  battle.phase = P.action_playing;
  killAllEnemies();
  battle._finishAction();
  assert(battle.ultimateQueue.length === 0, 'ultimateQueue 清空', `length=${battle.ultimateQueue.length}`);

  // ---- T7: _finishWaveTransition 正确生成新波次 ----
  console.log('\n[T7] _finishWaveTransition 正确生成新波次敌人');
  setupWave(0);
  battle.currentWaveIndex = 1; // 模拟已递增到第 2 波
  battle.phase = P.wave_transition;
  battle.phaseTimer = 0;
  const oldEnemyUids = battle.enemies.map(e => e.uid);
  battle._finishWaveTransition();
  assert(battle.enemies.length > 0, '新波次敌人生成', `enemies.length=${battle.enemies.length}`);
  assert(battle.enemies.every(e => e.alive), '新敌人全部存活', `${battle.enemies.filter(e=>e.alive).length}/${battle.enemies.length} alive`);
  assert(battle.phase !== P.wave_transition, '离开 WAVE_TRANSITION', `phase=${battle.phase}`);
  // 检查 AV 包含新敌人
  const avSnap = battle.av.debugSnapshot();
  const newEnemyInAv = avSnap.some(u => u.type === 'enemy' && u.alive);
  assert(newEnemyInAv, '新敌人已注册到 AV', `AV units: ${avSnap.length}`);

  // ---- T8: 连续多波次完整流程（3 波）----
  console.log('\n[T8] 连续多波次完整流程（3 波模拟）');
  setupWave(0);
  let waveCleared = 0;
  let stuck = false;
  for (let wave = 0; wave < battle.waves.length; wave++) {
    battle.currentWaveIndex = wave;
    battle._spawnWave(wave);
    for (const e of battle.enemies) { e.hp = 10; e.maxHp = 10; e.alive = true; }
    // 重建 AV
    const AV = battle.av.constructor;
    battle.av = new AV();
    battle.av.register({ id: 'main', type: 'main', spd: 100, alive: true });
    battle.av.register({ id: 'support', type: 'support', spd: 100, alive: true });
    for (const e of battle.enemies) { battle.av.register({ id: e.uid, type: 'enemy', spd: 100, alive: true }); }

    // 模拟终结技清空当前波次
    battle._savedPhase = P.waiting_input;
    battle.phase = P.ultimate_playing;
    battle.phaseTimer = 0;
    battle.currentAnimation = null;
    killAllEnemies();
    battle._finishUltimate();

    if (wave < battle.waves.length - 1) {
      if (battle.phase !== P.wave_transition) {
        console.error(`  ❌ 波次 ${wave + 1} 清空后未进入 WAVE_TRANSITION，phase=${battle.phase}`);
        stuck = true; failed++; break;
      }
      // 模拟 WAVE_TRANSITION 完成
      battle.phaseTimer = 1000;
      battle._finishWaveTransition();
      waveCleared++;
    } else {
      if (battle.phase !== P.victory) {
        console.error(`  ❌ 最后一波清空后未 VICTORY，phase=${battle.phase}`);
        stuck = true; failed++; break;
      }
      waveCleared++;
    }
  }
  if (!stuck) {
    assert(true, `3 波次全部切换成功（${waveCleared} 次切换）`);
  }

  // ---- 恢复原始状态 ----
  console.log('\n========================================');
  battle.waves = orig.waves;
  battle.enemies = orig.enemies;
  battle.phase = orig.phase;
  battle.phaseTimer = orig.phaseTimer;
  battle.av = orig.av;
  battle.currentWaveIndex = orig.currentWaveIndex;
  battle.ultimateQueue = orig.ultimateQueue;
  battle._savedPhase = orig._savedPhase;
  battle.currentAnimation = orig.currentAnimation;
  battle.currentActor = orig.currentActor;
  battle.actionCount = orig.actionCount;
  Object.assign(battle.mainTank, orig.mainTank);
  Object.assign(battle.supportTank, orig.supportTank);

  const total = passed + failed;
  console.log(`🧪 测试完成：${passed}/${total} 通过${failed > 0 ? `，${failed} 失败` : ''}`);
  if (failed === 0) console.log('🎉 所有波次切换路径正常！');
  console.log('📝 已恢复原始战斗状态，可继续游戏');
})();

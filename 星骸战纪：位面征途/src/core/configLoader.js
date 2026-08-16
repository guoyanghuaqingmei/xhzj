/**
 * configLoader.js
 * -----------------------------------------------------------------------------
 * 读取项目根目录 config.json，按字段分桶暴露给各状态。
 *
 * 设计契约：对应设计文档 §11 config.json 完整版。
 * 为避免循环依赖，Loader 不依赖 Game/StateMachine，纯静态异步 fetch。
 *
 * 用法：
 *   import { loadConfig, getGameMeta, getSplashTiming, loadGameData } from './core/configLoader.js';
 *   await loadConfig();
 *   await loadGameData();
 *   const meta = getGameMeta();
 *   const tanks = getTanks();
 */

let CACHED = null;
let LOADING = null;

// 游戏数据缓存（tanks / enemies / buffs / stages）
let DATA_CACHE = null;
let DATA_LOADING = null;

const FALLBACK = Object.freeze({
  version: '7.1.0',
  designResolution: { w: 1280, h: 720 },
  gameMeta: {
    titleMain: '星骸战纪',
    titleSub: '位面征途',
    titleFull: '星骸战纪：位面征途',
    splashStartText: '按任意键开始',
    titleGradientStops: '#f0f8ff,#87cefa,#4a6fd9,#1e3a8a',
    titleStrokeGradientStops: '#a0c4ff,#6ba3ff,#3a5fcd',
    titleGlowColor: '#87cefa',
    nameDate: '2026-08-15',
    formerCodeName: '肉鸽坦克大战',
  },
  splashTimingMs: {
    blackScreenEnd: 1200,
    titleFadeAt: 1200,
    titleFadeDur: 1200,
    shineSweepAt: 2400,
    shineSweepDur: 300,
    subtitleFadeAt: 2700,
    subtitleFadeDur: 400,
    startPromptAt: 3100,
    skippableAt: 3500,
    autoJumpAt: 8000,
  },
  darkMode: {
    titleGlowBoost: 1.6,
    starBrightnessBoost: 1.4,
    bgGlowAlpha: 0.12,
    buttonShineDurationMs: 4000,
    primaryPulseDurationMs: 2800,
    starPulseDurationMs: 2200,
    barShineDurationMs: 2500,
  },
  // §11 完整参数的精简默认值（完整版从 config.json 读取）
  pilotHp: {
    start: 80,
    max: 100,
    onVictoryGain: 2,
    failBasePenalty: { normal: 8, advanced: 12, boss: 18 },
    failPlaneMultiplier: [1, 1.2, 1.4],
    failMinPenalty: 3,
    failMaxPenalty: 40,
  },
  balance: {
    battleBaseMaxHp: 10000,
    supportHpBonus: 1481,
    playerBaseAtk: 20,
    playerBaseSpd: 100,
    critRateBase: 0.1,
    critDmgBase: 1.5,
    dotStackCap: 200,
    dotInheritRatio: 0.5,
    dotDecayPerAction: 1,
    dotTransferRatio: 24,
    shieldDecayPerAction: 0.1,
    healOverflowToShield: true,
    breakDefBase: 1.5,
  },
  actionValue: {
    AV_BASE: 10000,
    avQueueDisplayCount: 6,
    avClockFreezeOnUltimate: true,
    tieBreakPriority: ['main', 'support', 'enemy'],
  },
  battleTimeout: {
    normalStage: 30,
    advancedStage: 40,
    bossPerPhase: 25,
    warningThreshold: 5,
    dangerThreshold: 3,
    resetOnBossPhaseBreak: true,
    ultimateDoesNotCount: true,
  },
  skillPoint: {
    max: 5,
    start: 3,
    basicGain: 1,
    skillCost: 1,
    ultimateCost: 0,
    resetEachBattle: true,
  },
  energy: {
    max: 60,
    init: 30,
    basicGain: 10,
    skillGain: 20,
    onDamagedGain: 10,
    onKillGain: 15,
    onBreakGain: 20,
    onBossPhaseBreakGain: 30,
    ultimateCost: 60,
  },
  bossPhases: { plane1: 2, plane2: 2, plane3: 3 },
  bossPhaseGifts: {
    extraAP: 1,
    healRatio: 0.15,
    atkBuffTurns: 2,
    atkBuffMul: 1.25,
  },
  // v8.3 韧性条重构：参考《崩坏：星穹铁道》。普通敌人韧条=100，击破坦克削韧(30/40/50)，直伤坦克削韧(10/20/30)
  enemiesBase: {
    mobA:      { hp: 4000, atk: 12, spd: 80,  toughness: 100 },
    mobB:      { hp: 3600, atk: 14, spd: 95,  toughness: 90 },
    elite:     { hp: 3000, atk: 20, spd: 90,  toughness: 220 },
    eliteWave1:{ hp: 2100, atk: 18, spd: 85,  toughness: 160 },
    bossPlane1_P1: { hp: 1500, atk: 28, spd: 100, toughness: 400 },
    bossPlane1_P2: { hp: 1200, atk: 32, spd: 110, toughness: 360 },
    bossPlane2_P1: { hp: 3000, atk: 35, spd: 110, toughness: 600 },
    bossPlane2_P2: { hp: 2500, atk: 40, spd: 120, toughness: 540 },
    bossPlane3_P1: { hp: 4500, atk: 45, spd: 120, toughness: 900 },
    bossPlane3_P2: { hp: 4000, atk: 50, spd: 130, toughness: 840 },
    bossPlane3_P3: { hp: 3500, atk: 55, spd: 140, toughness: 760 },
  },
  planeScaling: {
    hpMultiplier:        [1.0, 2.0, 4.0],
    atkMultiplier:       [1.0, 1.25, 1.6],
    toughnessMultiplier: [1.0, 1.5, 2.5],
    spdMultiplier:       [1.0, 1.1, 1.2],
    lootBonus:           [0, 10, 20],
  },
  buffPool: {
    rarityWeight: { common: 60, rare: 30, epic: 10 },
    maxStack: 5,
  },
  coinSystem: {
    initial: 5,
    max: 99,
    baseVictory: 4,
    planeBaseVictory: [4, 4, 8],
    eliteBonus: 2,
    bossKillBonus: 5,
    streakTable: [0, 1, 2, 3, 4, 5],
    streakCapAtLayer: 6,
    interestPer10Coins: 1,
    interestMax: 5,
    interestComputeOn: 'beforeSettle',
    buffPrice: { common: 1, rare: 2, epic: 4 },
    refreshPrice: [1, 1, 2],
    shopSize: 3,
    maxLock: 1,
    minPurchaseBeforeLeave: 1,
  },
  difficulty: {
    levels: {
      easy:      { pilotHpStart: 90, enemyModifierCount: 0, playerModifierCount: 0, hpScaling: 0.85, atkScaling: 0.40, toughnessScaling: 0.85 },
      normal:    { pilotHpStart: 80, enemyModifierCount: 1, playerModifierCount: 0, hpScaling: 1.00, atkScaling: 0.55, toughnessScaling: 1.00 },
      hard:      { pilotHpStart: 70, enemyModifierCount: 2, playerModifierCount: 1, hpScaling: 1.30, atkScaling: 0.70, toughnessScaling: 1.30 },
      nightmare: { pilotHpStart: 60, enemyModifierCount: 3, playerModifierCount: 2, hpScaling: 1.70, atkScaling: 0.85, toughnessScaling: 1.70 },
      inferno:   { pilotHpStart: 50, enemyModifierCount: 4, playerModifierCount: 3, hpScaling: 2.20, atkScaling: 1.00, toughnessScaling: 2.20 },
    },
    default: 'normal',
  },
  levelSystem: {
    storageKey: 'rogue_plane_account_level_v1',
    levelMax: 100,
    expCurveBase: 100,
    expCurvePower: 1.5,
    expCurveLinear: 50,
  },
  nameSaber: {
    enabled: true,
    chargesPerRun: 1,
    healTo: 1,
    flashDurationMs: 200,
    bannerText: '名刀·稳',
    bannerDurationMs: 1500,
    soundEffect: 'metal_clink',
  },
  achievement: {
    storageKey: 'rogue_plane_achievements_v1',
    totalCount: 30,
    toastDisplayMs: 3000,
    toastQueueMax: 3,
  },
  fx_feel: {
    critShakeAmpPerDamage: 0.05,
    critShakeDurationMs: 200,
    breakSlowMoScale: 0.3,
    breakSlowMoDurationMs: 300,
    breakFlashDurationMs: 150,
    bossPhaseBannerMs: 1500,
    betweenActionsDelayMs: 300,
    betweenUnitsDelayMs: 500,
    waveTransitionMs: 800,
    floatingTextSpeed: 1.5,
    floatingTextLifeMs: 900,
    ultimateCinematicMs: 1200,
    ultimateReadyPulseMs: 800,
    doubleUltimateReadyHintMs: 1000,
    timeoutVignetteMs: 400,
    timeoutBannerMs: 1500,
    achievementToastSlideMs: 300,
    coinSettlePanelFadeMs: 800,
    coinSettleLineAppearMs: 150,
    coinSettleButtonDelayMs: 1500,
    coinHudPulseMs: 200,
    shopCardPurchaseFlyMs: 300,
    shopCardFlipMs: 500,
    shopEnterSlideMs: 400,
    nameSaberFlashMs: 200,
    nameSaberBannerMs: 1500,
    difficultyModifierIconHoverMs: 200,
    accountLevelBarSlideMs: 400,
    accountLevelBuffUnlockToastMs: 2500,
  },
  autoBattle: {
    enabled: true,
    defaultOn: false,
    thinkDelayMs: 300,
    ultimateAutoFire: true,
    supportHealThreshold: 0.5,
    supportShieldThreshold: 0.3,
    targetSelection: {
      direct: 'lowestHp',
      break: 'highestToughness',
      dot: 'highestHp',
    },
  },
  speedMode: {
    levels: [1, 1.5, 2],
    default: 1,
    affectsAnimationOnly: true,
    minDurationFloorMs: 16,
    exemptParams: [
      'critShakeAmpPerDamage',
      'breakSlowMoScale',
      'floatingTextSpeed',
      'critShakeDurationMs',
    ],
    exemptScopes: ['splashTimingMs.*'],
    exemptStates: ['SplashState'],
  },
});

// 数据文件默认空骨架（仅在 fetch 失败时兜底）
const DATA_FALLBACK = Object.freeze({
  tanks: { tanks: [] },
  enemies: { enemies: [] },
  buffs: { buffs: [] },
  stages: { planes: [] },
});

function merge(base, extra) {
  if (typeof base !== 'object' || base === null || typeof extra !== 'object' || extra === null) return extra ?? base;
  if (Array.isArray(base) || Array.isArray(extra)) return extra ?? base;
  const out = { ...base };
  for (const k of Object.keys(extra)) {
    out[k] = k in base ? merge(base[k], extra[k]) : extra[k];
  }
  return out;
}

export async function loadConfig() {
  if (CACHED) return CACHED;
  if (LOADING) return LOADING;
  LOADING = (async () => {
    try {
      const res = await fetch('./config.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      CACHED = merge(FALLBACK, json);
    } catch (err) {
      console.warn('[configLoader] 读取 config.json 失败，使用内嵌默认值：', err);
      CACHED = JSON.parse(JSON.stringify(FALLBACK));
    }
    document.title = CACHED.gameMeta.titleFull || document.title;
    const root = document.getElementById('game-root');
    if (root) root.classList.remove('loading');
    return CACHED;
  })();
  return LOADING;
}

export function getConfig() {
  return CACHED || JSON.parse(JSON.stringify(FALLBACK));
}

// ============ 游戏数据文件加载（tanks/enemies/buffs/stages）============

async function fetchJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status} @ ${path}`);
  return await res.json();
}

export async function loadGameData() {
  if (DATA_CACHE) return DATA_CACHE;
  if (DATA_LOADING) return DATA_LOADING;
  DATA_LOADING = (async () => {
    const [tanks, enemies, buffs, stages] = await Promise.all([
      fetchJson('./data/tanks.json').catch(err => {
        console.warn('[configLoader] 读取 tanks.json 失败：', err);
        return DATA_FALLBACK.tanks;
      }),
      fetchJson('./data/enemies.json').catch(err => {
        console.warn('[configLoader] 读取 enemies.json 失败：', err);
        return DATA_FALLBACK.enemies;
      }),
      fetchJson('./data/buffs.json').catch(err => {
        console.warn('[configLoader] 读取 buffs.json 失败：', err);
        return DATA_FALLBACK.buffs;
      }),
      fetchJson('./data/stages.json').catch(err => {
        console.warn('[configLoader] 读取 stages.json 失败：', err);
        return DATA_FALLBACK.stages;
      }),
    ]);
    DATA_CACHE = { tanks, enemies, buffs, stages };
    return DATA_CACHE;
  })();
  return DATA_LOADING;
}

// ============ 访问器：config 块 ============

export function getGameMeta()       { return getConfig().gameMeta; }
export function getSplashTiming()   { return getConfig().splashTimingMs; }
export function getDarkMode()       { return getConfig().darkMode; }
export function getDesignRes()      { return getConfig().designResolution; }
export function getPilotHp()        { return getConfig().pilotHp; }
export function getBalance()        { return getConfig().balance; }
export function getActionValue()    { return getConfig().actionValue; }
export function getBattleTimeout()  { return getConfig().battleTimeout; }
export function getSkillPoint()     { return getConfig().skillPoint; }
export function getEnergy()         { return getConfig().energy; }
export function getBossPhases()     { return getConfig().bossPhases; }
export function getBossPhaseGifts() { return getConfig().bossPhaseGifts; }
export function getPlaneScaling()   { return getConfig().planeScaling; }
export function getBuffPool()       { return getConfig().buffPool; }
export function getCoinSystem()     { return getConfig().coinSystem; }
export function getDifficulty()     { return getConfig().difficulty; }
export function getLevelSystem()    { return getConfig().levelSystem; }
export function getNameSaber()      { return getConfig().nameSaber; }
export function getAchievement()    { return getConfig().achievement; }
export function getFxFeel()         { return getConfig().fx_feel; }
export function getAutoBattle()     { return getConfig().autoBattle; }
export function getSpeedMode()      { return getConfig().speedMode; }
export function getEnemiesBase()    { return getConfig().enemiesBase; }

// ============ 访问器：游戏数据 ============

export function getData()           { return DATA_CACHE || JSON.parse(JSON.stringify(DATA_FALLBACK)); }
export function getTanks()          { return getData().tanks.tanks; }
export function getTank(id)         { return getTanks().find(t => t.id === id) || null; }
export function getEnemies()        { return getData().enemies.enemies; }
export function getEnemy(id)        { return getEnemies().find(e => e.id === id) || null; }
export function getBuffs()          { return getData().buffs.buffs; }
export function getBuff(id)         { return getBuffs().find(b => b.id === id) || null; }
export function getStages()         { return getData().stages; }
export function getPlanes()         { return getData().stages.planes; }
export function getPlane(planeId)   { return getPlanes().find(p => p.id === planeId) || null; }
export function getStage(stageId) {
  for (const plane of getPlanes()) {
    const stage = plane.stages.find(s => s.stageId === stageId);
    if (stage) return { plane, stage };
  }
  return null;
}

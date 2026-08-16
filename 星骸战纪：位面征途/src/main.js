/**
 * main.js
 * -----------------------------------------------------------------------------
 * 启动入口：创建 canvas（按设计分辨率 1280×720 内部分辨率，自动缩放到视口），
 * 加载 config.json，进入 SplashState → 退出后提示（占位）主菜单。
 *
 * 对应设计文档 §10.3 状态机。
 * 为保持最小可用实现，这里未实例化完整的 StateMachine / Game，而是裸跑一个
 * 小型驱动；等 Builder 生成完整代码时，可按同样的接口替换为正式架构。
 *
 * 外部 API（用于未来扩展）：
 *   window.__GAME__ = { goto(stateName) }
 */

import { loadConfig, loadGameData, getDesignRes, getGameMeta } from './core/configLoader.js?v=20260817_06';
import { SplashState } from './states/SplashState.js?v=20260817_06';
import { MainMenuState } from './states/MainMenuState.js?v=20260817_06';
import { DifficultySelectState } from './states/DifficultySelectState.js?v=20260817_06';
import { TankSelectState } from './states/TankSelectState.js?v=20260817_06';
import { BattleState } from './states/BattleState.js?v=20260817_06';
import { BuffShopState } from './states/BuffShopState.js?v=20260817_06';
import { PlaneResultState } from './states/PlaneResultState.js?v=20260817_06';
import { AchievementState } from './states/AchievementState.js?v=20260817_06';
import { LevelDetailState } from './states/LevelDetailState.js?v=20260817_06';
import { GameOverState } from './states/GameOverState.js?v=20260817_06';
import { SaveManager } from './core/SaveManager.js?v=20260817_06';
import { LevelSystem } from './core/LevelSystem.js?v=20260817_06';

const STATES = Object.freeze({
  SPLASH:              'splash',
  MAIN_MENU:           'main_menu',
  DIFFICULTY_SELECT:   'difficulty_select',
  TANK_SELECT:         'tank_select',
  BATTLE:              'battle',
  BUFF_SHOP:           'buff_shop',
  PLANE_RESULT:        'plane_result',
  ACHIEVEMENT:         'achievement',
  LEVEL_DETAIL:        'level_detail',
  GAME_OVER:           'game_over',
});

class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.logical = { w: 1280, h: 720 }; // 会在 resize 中被覆盖
    this.scale = 1;
    this.lastTs = 0;
    this.running = false;

    this.current = null;
    this.stateName = null;

    this._onResize = this._onResize.bind(this);
    this._frame = this._frame.bind(this);
  }

  async start() {
    const cfg = await loadConfig();
    await loadGameData();
    const { w, h } = cfg.designResolution;
    this.logical.w = w;
    this.logical.h = h;
    this.canvas.width  = w;
    this.canvas.height = h;
    this._onResize();
    window.addEventListener('resize', this._onResize);
    this.save = new SaveManager();
    this.levelSystem = new LevelSystem(this.save);
    this.run = null;
    // 进入 Splash
    this.goto(STATES.SPLASH);
    this.running = true;
    this.lastTs = performance.now();
    requestAnimationFrame(this._frame);

    // 全局暴露紧急 fallback：当 Button.onClick 异常时跳主菜单，避免永久卡死
    // 注意：用 Object.assign 合并，不覆盖顶层已存在的 state/current/gameObj getter
    if (!window.__GAME__) window.__GAME__ = {};
    Object.assign(window.__GAME__, {
      goto: (name, payload) => this.goto(name, payload),
      emergency: () => {
        console.error('[__GAME__] emergency: 跳回 main_menu');
        try { this.current?.exit?.(); } catch (_) {}
        this.goto(STATES.MAIN_MENU);
      },
    });
  }

  goto(name, payload) {
    if (this.current && typeof this.current.exit === 'function') this.current.exit();
    this.stateName = name;
    let instance = null;
    const done = (nextName, meta) => this.goto(nextName, meta);
    const gameCtx = {
      save: this.save,
      run: this.run,
      setRun: r => { this.run = r; },
      levelSystem: this.levelSystem,
    };
    switch (name) {
      case STATES.SPLASH:             instance = new SplashState(); break;
      case STATES.MAIN_MENU:          instance = new MainMenuState(); break;
      case STATES.DIFFICULTY_SELECT:  instance = new DifficultySelectState(); break;
      case STATES.TANK_SELECT:        instance = new TankSelectState(); break;
      case STATES.BATTLE:             instance = new BattleState(); break;
      case STATES.BUFF_SHOP:          instance = new BuffShopState(); break;
      case STATES.PLANE_RESULT:       instance = new PlaneResultState(); break;
      case STATES.ACHIEVEMENT:        instance = new AchievementState(); break;
      case STATES.LEVEL_DETAIL:       instance = new LevelDetailState(); break;
      case STATES.GAME_OVER:          instance = new GameOverState(); break;
      default:
        console.warn('[main.js] 未知状态，回退到 splash', name);
        instance = new SplashState();
    }
    this.current = instance;
    if (typeof this.current.enter === 'function') this.current.enter(this.ctx, done, payload, gameCtx);
  }

  _onResize() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const { w, h } = this.logical;
    // 保持 16:9 最大比例 letterbox（CSS 端直接铺满 canvas，我们在 draw 前做 setTransform）
    const scale = Math.min(vw / w, vh / h);
    this.scale = scale;
    // Canvas 显示尺寸 = CSS 100%，我们在 draw 前变换坐标系
    const ox = (vw - w * scale) / 2;
    const oy = (vh - h * scale) / 2;
    this._offset = { x: ox / scale, y: oy / scale, scale };
    // 为了高 DPI，把 canvas backing store 乘以 devicePixelRatio（上限 2x，性能友好）
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.clientWidth && this.canvas.clientHeight) {
      const cssW = this.canvas.clientWidth;
      const cssH = this.canvas.clientHeight;
      if (this.canvas.width !== Math.round(cssW * dpr) || this.canvas.height !== Math.round(cssH * dpr)) {
        this.canvas.width  = Math.max(1, Math.round(cssW * dpr));
        this.canvas.height = Math.max(1, Math.round(cssH * dpr));
      }
    }
  }

  _frame(ts) {
    if (!this.running) return;
    const dtMs = Math.min(60, ts - this.lastTs);
    this.lastTs = ts;

    // ---- update ----
    // try/catch 保护：update 抛异常不能中断 rAF 循环，否则页面永久卡死
    if (this.current && typeof this.current.update === 'function') {
      try {
        this.current.update(dtMs);
      } catch (e) {
        console.error('[main.js] update 异常：', e);
        this._updateErrCount = (this._updateErrCount || 0) + 1;
        // 连续异常过多：emergency 跳主菜单，避免死循环
        if (this._updateErrCount > 10) {
          console.error('[main.js] update 连续异常过多，emergency 跳回 main_menu');
          this._updateErrCount = 0;
          try { this.current?.exit?.(); } catch (_) {}
          try { this.goto(STATES.MAIN_MENU); } catch (_) {}
        }
      }
    }

    // ---- render ----
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // 底色（letterbox 区域）
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    // 缩放到 logical 坐标系：DPR 已体现在 canvas 像素数，cssW/logicalW 是 scale
    const cssW = this.canvas.clientWidth || W;
    const cssH = this.canvas.clientHeight || H;
    const sx = (cssW / this.logical.w) * (W / cssW); // = W / logical.w
    const sy = (cssH / this.logical.h) * (H / cssH);
    const scaleToUse = Math.min(sx, sy);
    const offX = (W - this.logical.w * scaleToUse) / 2;
    const offY = (H - this.logical.h * scaleToUse) / 2;
    ctx.setTransform(scaleToUse, 0, 0, scaleToUse, offX, offY);

    // try/catch 保护：render 抛异常不能中断 rAF 循环（低血死亡/异常敌人属性等渲染边界）
    if (this.current && typeof this.current.render === 'function') {
      try {
        this.current.render(ctx, this.logical.w, this.logical.h);
      } catch (e) {
        console.error('[main.js] render 异常：', e);
      }
    }

    requestAnimationFrame(this._frame);
  }

}

// ---- 启动 ----------------------------------------------------------------

const canvas = document.getElementById('game-canvas');
const game = new Game(canvas);
window.__GAME__ = {
  goto: (name, payload) => game.goto(name, payload),
  get state() { return game.stateName; },
  get current() { return game.current; },
  get gameObj() { return game; },
};
game.start().catch(err => {
  console.error('[main.js] 启动失败：', err);
  const root = document.getElementById('game-root');
  if (root) {
    root.innerHTML = `<pre style="color:#ffb4b4;padding:24px;font-size:13px;">启动失败\n${String(err?.stack || err)}</pre>`;
  }
});

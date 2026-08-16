/**
 * MainMenuState.js
 * -----------------------------------------------------------------------------
 * 主菜单状态：对应设计文档 §8.2 主菜单（MainMenu）
 *
 * 架构决策（v7 响应式改进）：
 *   - Canvas 绘制：背景星空动画 + 大标题艺术字 + 底部装饰
 *   - DOM 叠加层：4 个按钮 + 等级 HUD + 版本号
 *   - 原因：纯 Canvas 按钮在 letterbox 缩放后无法保证移动端 ≥48px 触摸区域；
 *           DOM 叠加层利用 CSS media queries 实现标准响应式，触摸区域有保障
 *
 * 按钮列表：开始游戏（主按钮）/ 成就（带徽标）/ 图鉴 / 设置
 * 等级 HUD：右上角 Lv.XX + 进度条（可点击进入等级详情页）
 *
 * 响应式断点（main-menu.css）：
 *   - 桌面端 ≥768px：右侧纵向，按钮 280×64
 *   - 平板端 481–767px：右侧纵向，按钮 240×56
 *   - 移动竖屏 ≤480px：底部全宽堆叠，按钮 100%×52
 *   - 移动横屏 ≤500h：底部 2×2 网格，按钮 48px 高
 *
 * 依赖：StarField.js（背景）、configLoader（gameMeta）
 */

import { StarField } from '../utils/StarField.js?v=20260817_06';
import { GameState } from '../core/GameState.js?v=20260817_06';
import { RogueRun } from '../core/RogueRun.js?v=20260817_06';
import { getGameMeta, getDarkMode, getDesignRes } from '../core/configLoader.js?v=20260817_06';

const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeOutExpo  = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const clamp        = (v, a, b) => Math.max(a, Math.min(b, v));

// 渐变色常量（月亮蓝系 · 与 SplashState 一致 · §8.1 规格）
const TITLE_GRADIENT_STOPS = [
  { offset: 0.00, color: '#f0f8ff' },  // 月华银白
  { offset: 0.30, color: '#87cefa' },  // 月光蓝
  { offset: 0.60, color: '#4a6fd9' },  // 深空蓝
  { offset: 1.00, color: '#1e3a8a' },  // 午夜靛蓝
];
const STROKE_GRADIENT_STOPS = [
  { offset: 0.00, color: '#a0c4ff' },  // 淡蓝
  { offset: 0.50, color: '#6ba3ff' },  // 亮蓝
  { offset: 1.00, color: '#3a5fcd' },  // 深蓝
];

export class MainMenuState extends GameState {
  constructor() {
    super();
    const { w, h } = getDesignRes();
    this.designW = w;
    this.designH = h;
    this.bg = new StarField({ designW: w, designH: h, extraDrift: 1 });
    this._enterTs = 0;
    this.overlay = null;
    this._mouseMoveHandler = null;
    this._parallaxTarget = { x: 0, y: 0 };
    // 暗黑模式检测（v7）：系统暗黑模式下增强标题发光+背景光晕
    this._isDark = typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // ---- 状态机接口 --------------------------------------------------------

  enter(ctx, done, payload, gameCtx) {
    super.enter(ctx, done, payload, gameCtx);
    this._enterTs = performance.now();
    this._splashReason = payload?.reason || 'unknown';
    this._createDomOverlay();
    this._bindParallax();
  }

  exit() {
    this._unbindParallax();
    if (this.overlay && this.overlay.parentNode) {
      this.overlay.parentNode.removeChild(this.overlay);
    }
    this.overlay = null;
  }

  update(dtMs) {
    const now = performance.now();
    this.t = now - this._enterTs;
    // 视差缓动（鼠标移动 → 背景粒子跟随）
    this.bg.parallax.x += (this._parallaxTarget.x - this.bg.parallax.x) * 0.05;
    this.bg.parallax.y += (this._parallaxTarget.y - this.bg.parallax.y) * 0.05;
  }

  render(ctx, w, h) {
    const meta = getGameMeta();

    // 1) 背景渐变（深空蓝黑系，搭配月亮蓝标题）
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#050a1a');
    g.addColorStop(0.5, '#081229');
    g.addColorStop(1, '#02050f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // 2) 星空粒子背景（视差跟随鼠标；暗黑模式下更亮）
    const dtMs = 16.6;
    const dm = getDarkMode();
    const starBoost = this._isDark ? (dm.starBrightnessBoost || 1.4) : 1.0;
    const starAlpha = this._isDark ? Math.min(0.85 * starBoost, 1.0) : 0.85;
    this.bg.render(ctx, w, h, dtMs, starAlpha);

    // 2.5) 暗黑模式：标题背后追加月光蓝大范围光晕
    if (this._isDark) {
      const bgGlowAlpha = dm.bgGlowAlpha || 0.12;
      const cx = w / 2;
      const cy = h * 0.40;
      const r = Math.min(w, h) * 0.4;
      const glowGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      glowGrad.addColorStop(0, `rgba(135,206,250,${(bgGlowAlpha * 0.83).toFixed(3)})`);
      glowGrad.addColorStop(0.5, `rgba(74,111,217,${(bgGlowAlpha * 0.42).toFixed(3)})`);
      glowGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(0, 0, w, h);
    }

    // 3) 大标题艺术字「星骸战纪」+ 副标题「：位面征途」
    this._renderTitle(ctx, w, h, meta);

    // 4) 标题下方呼吸光晕小字
    this._renderSubtitleGlow(ctx, w, h, meta);

    // 5) 底部装饰坦克巡游（简化版：履印尘迹粒子）
    this._renderBottomDecor(ctx, w, h);
  }

  // ---- DOM 叠加层 --------------------------------------------------------

  _createDomOverlay() {
    const root = document.getElementById('game-root');
    if (!root) return;

    const meta = getGameMeta();
    const version = 'v7.1';

    // 读取存档状态
    const hasSave = this.save && this.save.hasSave();
    const lv = this.levelSystem;
    const lvNum = lv ? lv.level : 1;
    const lvExp = lv ? lv.exp : 0;
    const lvNeed = lv ? lv.expToNext : 200;
    const lvProgress = lv ? Math.round(lv.progress * 100) : 0;
    const achData = this.save ? this.save.loadAchievements() : { unlocked: [] };
    const achCount = (achData.unlocked || []).length;
    const achTotal = 10;

    this.overlay = document.createElement('div');
    this.overlay.className = 'main-menu-overlay';
    this.overlay.innerHTML = `
      <!-- 等级 HUD（右上角） -->
      <div class="mm-level-hud" data-action="level-detail" role="button" tabindex="0" aria-label="等级详情">
        <div class="mm-level-badge">
          <span class="mm-level-star"></span>
          Lv.${lvNum}
        </div>
        <div class="mm-level-bar">
          <div class="mm-level-bar-fill" style="width: ${lvProgress}%"></div>
        </div>
        <div class="mm-level-text">已获 ${lvExp} / 需 ${lvNeed === Infinity ? 'MAX' : lvNeed}</div>
      </div>

      <!-- 按钮组 -->
      <div class="mm-buttons">
        ${hasSave ? `<button class="mm-btn mm-btn-continue" data-action="continue" aria-label="继续游戏">继续游戏</button>` : ''}
        <button class="mm-btn mm-btn-primary" data-action="start" aria-label="开始游戏">
          ${hasSave ? '新游戏' : '开始游戏'}
        </button>
        <button class="mm-btn" data-action="achievements" aria-label="成就">
          成就<span class="mm-badge">${achCount}/${achTotal}</span>
        </button>
        <button class="mm-btn" data-action="level-detail" aria-label="等级详情">
          等级详情
        </button>
      </div>

      <!-- 底部版本号 -->
      <div class="mm-footer">${meta.titleFull} ${version} · 进入方式：${this._splashReason === 'auto-jump' ? '自动' : '手动'}</div>
    `;

    // 绑定按钮点击
    const buttons = this.overlay.querySelectorAll('[data-action]');
    buttons.forEach(btn => {
      const action = btn.dataset.action;
      const handler = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._onButtonAction(action, btn);
      };
      btn.addEventListener('click', handler);
      if (btn.tagName !== 'BUTTON') {
        btn.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            handler(ev);
          }
        });
      }
    });

    root.appendChild(this.overlay);
  }

  _onButtonAction(action, btn) {
    // 视觉反馈：按钮按下脉冲
    btn.style.transition = 'transform 0.08s ease';
    btn.style.transform = 'scale(0.96)';
    setTimeout(() => {
      btn.style.transform = '';
      btn.style.transition = '';
    }, 80);

    switch (action) {
      case 'continue':
        this._continueRun();
        break;
      case 'start':
        this.done('difficulty_select', {});
        break;
      case 'achievements':
        this.done('achievement', {});
        break;
      case 'level-detail':
        this.done('level_detail', {});
        break;
      default:
        console.warn('[MainMenu] 未知按钮动作：', action);
    }
  }

  /**
   * 继续游戏：从存档恢复 RogueRun，直接进入当前关卡战斗。
   */
  _continueRun() {
    if (!this.save || !this.save.hasSave()) return;
    const run = new RogueRun(this.save, this.levelSystem);
    const profile = run.resumeRun();
    if (!profile) return;
    this.setRun(run);
    const current = run.getCurrentStage();
    if (!current) {
      // 存档异常：回退到难度选择
      this.done('difficulty_select', {});
      return;
    }
    this.done('battle', {
      stage: current.stage,
      plane: current.plane,
      profile: run.profile,
      levelSystem: this.levelSystem,
      runState: run.runState,
    });
  }

  // ---- 视差（鼠标/触摸移动 → 背景粒子跟随） -------------------------------

  _bindParallax() {
    this._mouseMoveHandler = (e) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let cx, cy;
      if (e.touches && e.touches.length > 0) {
        cx = e.touches[0].clientX;
        cy = e.touches[0].clientY;
      } else {
        cx = e.clientX;
        cy = e.clientY;
      }
      // 归一化到 -1..1
      this._parallaxTarget.x = (cx / vw - 0.5) * 2;
      this._parallaxTarget.y = (cy / vh - 0.5) * 2;
    };
    window.addEventListener('mousemove', this._mouseMoveHandler);
    window.addEventListener('touchmove', this._mouseMoveHandler, { passive: true });
  }

  _unbindParallax() {
    if (this._mouseMoveHandler) {
      window.removeEventListener('mousemove', this._mouseMoveHandler);
      window.removeEventListener('touchmove', this._mouseMoveHandler);
    }
  }

  // ---- Canvas 渲染：标题（渐变色 + 居中 + 整体淡入，与 Splash 一致） -----

  _renderTitle(ctx, w, h, meta) {
    const chars = Array.from(meta.titleMain || '星骸战纪');
    const fontSize = Math.max(48, Math.round(96 * Math.min(w / 1280, h / 720)));

    // 入场动画：整体淡入（与 Splash 风格一致，不再逐字 stagger）
    const fadeDur = 600;
    const fadeT = clamp(this.t / fadeDur, 0, 1);
    const alpha = easeOutExpo(fadeT);
    const yOffset = (1 - alpha) * 16;
    if (alpha < 0.01) return;

    ctx.save();
    ctx.font = `700 ${fontSize}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 测量总宽度 + 居中起始 X
    const tracking = fontSize * 0.04;
    const widths = chars.map(c => ctx.measureText(c).width + tracking);
    const totalWidth = widths.reduce((a, b) => a + b, 0) - tracking;
    const startX = (w - totalWidth) / 2;
    const baseline = h * 0.40 + yOffset;

    // 颜色提亮（与 Splash 一致）
    const colorBoost = clamp(fadeT * 1.3, 0, 1);

    // 横向渐变填充
    const fillGrad = ctx.createLinearGradient(startX, 0, startX + totalWidth, 0);
    for (const stop of TITLE_GRADIENT_STOPS) {
      fillGrad.addColorStop(stop.offset, this._boostColor(stop.color, colorBoost));
    }
    // 横向渐变描边
    const strokeGrad = ctx.createLinearGradient(startX, 0, startX + totalWidth, 0);
    for (const stop of STROKE_GRADIENT_STOPS) {
      strokeGrad.addColorStop(stop.offset, this._boostColor(stop.color, colorBoost));
    }

    ctx.globalAlpha = alpha;
    ctx.shadowColor = '#87cefa';  // 月光蓝
    const dm = getDarkMode();
    const darkBoost = this._isDark ? (dm.titleGlowBoost || 1.6) : 1.0;
    ctx.shadowBlur = (4 + 26 * alpha) * darkBoost;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, fontSize * 0.04);
    ctx.strokeStyle = strokeGrad;

    // 描边
    let x = startX;
    for (let i = 0; i < chars.length; i++) {
      ctx.strokeText(chars[i], x, baseline);
      x += widths[i];
    }
    // 填充
    ctx.shadowBlur = 0;
    ctx.fillStyle = fillGrad;
    x = startX;
    for (let i = 0; i < chars.length; i++) {
      ctx.fillText(chars[i], x, baseline);
      x += widths[i];
    }

    // 副标题「：位面征途」（居中于主标题下方）
    const subAppearAt = 400;
    if (this.t >= subAppearAt) {
      const subFs = Math.max(22, Math.round(44 * Math.min(w / 1280, h / 720)));
      const subAlpha = clamp((this.t - subAppearAt) / 300, 0, 1);
      const subY = baseline + fontSize * 0.75;

      ctx.globalAlpha = subAlpha;
      ctx.font = `500 ${subFs}px "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.shadowColor = '#a0c4ff';
      ctx.shadowBlur = 12;
      const sg = ctx.createLinearGradient(w / 2 - 100, 0, w / 2 + 100, 0);
      sg.addColorStop(0, '#e8f4ff');
      sg.addColorStop(0.5, '#ffffff');
      sg.addColorStop(1, '#c0d8f0');
      ctx.fillStyle = sg;
      ctx.fillText(meta.titleSub || '：位面征途', w / 2, subY);
    }

    ctx.restore();
  }

  _boostColor(hex, boost) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgb(${Math.round(r * boost)},${Math.round(g * boost)},${Math.round(b * boost)})`;
  }

  _renderSubtitleGlow(ctx, w, h, meta) {
    const glowAppearAt = 600;
    if (this.t < glowAppearAt) return;
    const alpha = clamp((this.t - glowAppearAt) / 400, 0, 1) * 0.6;
    const breath = 0.7 + 0.3 * Math.sin(this.t * 0.002);
    const fs = Math.max(11, Math.round(13 * Math.min(w / 1280, h / 720)));
    ctx.save();
    ctx.globalAlpha = alpha * breath;
    ctx.font = `300 ${fs}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#cfd8ff';
    ctx.fillText('— 穿越三位面 · 征途星骸 —', w / 2, h * 0.55);
    ctx.restore();
  }

  _renderBottomDecor(ctx, w, h) {
    // 简化版履印尘迹：底部几个淡色小点缓慢移动
    const appearAt = 800;
    if (this.t < appearAt) return;
    const alpha = clamp((this.t - appearAt) / 500, 0, 1) * 0.3;
    ctx.save();
    ctx.globalAlpha = alpha;
    const count = 12;
    for (let i = 0; i < count; i++) {
      const phase = (this.t * 0.00003 + i / count) % 1;
      const px = phase * (w + 40) - 20;
      const py = h - 20 - Math.sin(i * 1.7) * 8;
      const r = 1.5 + Math.sin(i * 3.1) * 0.5;
      ctx.fillStyle = `rgba(255,214,107,${0.15 + 0.1 * Math.sin(i * 5)})`;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(0.5, r), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

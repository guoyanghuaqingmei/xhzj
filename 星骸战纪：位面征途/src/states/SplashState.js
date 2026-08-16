/**
 * SplashState.js
 * -----------------------------------------------------------------------------
 * 启动页状态（v7 星铁风格重写）：对应设计文档 §8.1
 *
 * 演出时间轴（ms）—— 参考崩坏：星穹铁道启动页：
 *   0    → 纯黑屏（全黑，营造从黑暗中浮现的氛围）
 *   1200 → 主标题「星骸战纪」整体淡入开始（alpha 0→1，持续 1200ms）
 *          渐变色：深空靛蓝 #4a3aff → 星云紫 #9d4edd → 玫红 #ff6b9d → 晨星金 #ffd66b
 *          背景星空粒子同步从 0 开始极缓慢淡入
 *   2400 → 主标题完全显示，追加一道高光横扫（左→右，300ms）
 *   2700 → 副标题「：位面征途」淡入（居中，银白渐变）
 *   3100 → 底部「按任意键开始」呼吸闪烁
 *   3500 → 可点跳过 / 按任意键
 *   8000 → 无操作自动跳转主菜单
 *
 * 渐变色方案（符合「星骸战纪」意象）：
 *   深空靛蓝（星空深邃）→ 星云紫（残骸能量）→ 玫红（战斗热血）→ 晨星金（征途光辉）
 *
 * 状态机契约：
 *   - enter(ctx, done) / update(dtMs) / render(ctx, w, h) / exit()
 *   - done('main_menu', { reason }) 通知切主菜单
 *
 * 防御：用 performance.now() 自治时间源，speedMode 不作用于 Splash（§7.10.3 + §7.10.8 ⑬）
 */

import { StarField } from '../utils/StarField.js?v=20260817_06';
import { getGameMeta, getSplashTiming, getDarkMode, getDesignRes } from '../core/configLoader.js?v=20260817_06';

const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeOutExpo  = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeInOutQuad= t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const clamp        = (v, a, b) => Math.max(a, Math.min(b, v));

// 「星骸战纪」渐变色（月亮蓝系）：月华银白 → 月光蓝 → 深空蓝 → 午夜靛蓝
const TITLE_GRADIENT_STOPS = [
  { offset: 0.00, color: '#f0f8ff' },  // 月华银白
  { offset: 0.30, color: '#87cefa' },  // 月光蓝
  { offset: 0.60, color: '#4a6fd9' },  // 深空蓝
  { offset: 1.00, color: '#1e3a8a' },  // 午夜靛蓝
];

// 描边渐变：淡蓝 → 亮蓝 → 深蓝
const STROKE_GRADIENT_STOPS = [
  { offset: 0.00, color: '#a0c4ff' },
  { offset: 0.50, color: '#6ba3ff' },
  { offset: 1.00, color: '#3a5fcd' },
];

export class SplashState {
  constructor() {
    const { w, h } = getDesignRes();
    this.designW = w;
    this.designH = h;
    this.bg = new StarField({ designW: w, designH: h });
    this.t = 0;
    this.done = null;
    this._finished = false;
    this._promptBlinkT = 0;
    // 暗黑模式检测（v7）：系统暗黑模式下增强标题发光+星空亮度
    this._isDark = typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // ---- 状态机接口 --------------------------------------------------------

  enter(ctx, done) {
    this.done = done;
    this._enterTs = performance.now();
    this.t = 0;
    this._finished = false;
    this._promptBlinkT = 0;
    this._bindInputs();
  }

  exit() {
    this._unbindInputs();
  }

  update(dtMs) {
    if (this._finished) return;
    const now = performance.now();
    this.t = now - this._enterTs;
    this._promptBlinkT = this.t;
    const tS = getSplashTiming();
    if (this.t >= tS.autoJumpAt) this._finish('auto-jump');
  }

  render(ctx, w, h) {
    const tS = getSplashTiming();
    const meta = getGameMeta();

    // 1) 背景：纯黑 → 极缓星空淡入
    this._renderBackdrop(ctx, w, h, tS);

    // 2) 主标题整体淡入 + 渐变色 + 高光横扫
    this._renderTitleMain(ctx, w, h, meta, tS);

    // 3) 副标题
    this._renderTitleSub(ctx, w, h, meta, tS);

    // 4) 开始提示（呼吸闪烁）
    this._renderStartPrompt(ctx, w, h, meta, tS);

    // 5) 跳过提示
    this._renderSkippableHint(ctx, w, h, tS);
  }

  // ---- 输入 --------------------------------------------------------------

  _bindInputs() {
    this._onAny = () => {
      const tS = getSplashTiming();
      if (this.t >= tS.skippableAt && !this._finished) this._finish('user-skip');
    };
    this._onKey = (e) => {
      this._onAny();
    };
    window.addEventListener('click', this._onAny);
    window.addEventListener('touchstart', this._onAny, { passive: true });
    window.addEventListener('keydown', this._onKey);
  }

  _unbindInputs() {
    window.removeEventListener('click', this._onAny);
    window.removeEventListener('touchstart', this._onAny);
    window.removeEventListener('keydown', this._onKey);
  }

  _finish(reason) {
    if (this._finished) return;
    this._finished = true;
    this._unbindInputs();
    if (typeof this.done === 'function') this.done('main_menu', { reason });
  }

  // ---- 分层渲染 ----------------------------------------------------------

  _renderBackdrop(ctx, w, h, tS) {
    // 阶段 1（0..blackScreenEnd）：纯黑，什么都不画
    // 阶段 2（blackScreenEnd..）：黑幕 + 星空极缓淡入
    const blackEnd = tS.blackScreenEnd || 1200;
    if (this.t < blackEnd) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
      return;
    }
    // 黑幕底色：径向渐变（比之前更暗，让星空缓缓浮现）
    const fadeProgress = clamp((this.t - blackEnd) / 2000, 0, 1);
    const darkLevel = 0.04 * fadeProgress;
    const g = ctx.createRadialGradient(
      w * 0.5, h * 0.48, Math.min(w, h) * 0.08,
      w * 0.5, h * 0.48, Math.max(w, h) * 0.75
    );
    g.addColorStop(0, `rgba(8,18,41,${darkLevel.toFixed(3)})`);
    g.addColorStop(0.7, `rgba(2,5,15,${(darkLevel * 0.5).toFixed(3)})`);
    g.addColorStop(1, '#000308');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // 星空粒子极缓淡入（暗黑模式下更亮）
    const starFadeBase = clamp((this.t - blackEnd) / 3000, 0, 1) * 0.6;
    const dm = getDarkMode();
    const starBoost = this._isDark ? (dm.starBrightnessBoost || 1.4) : 1.0;
    const starFade = this._isDark ? Math.min(starFadeBase * starBoost, 0.9) : starFadeBase;
    this.bg.render(ctx, w, h, 16.6, starFade);

    // 暗黑模式：标题背后追加月光蓝大范围光晕
    if (this._isDark && this.t >= (tS.titleFadeAt || 1200)) {
      const bgGlowAlpha = dm.bgGlowAlpha || 0.12;
      const glowAlpha = clamp((this.t - (tS.titleFadeAt || 1200)) / 1500, 0, 1) * bgGlowAlpha;
      const cx = w / 2;
      const cy = h * 0.46;
      const r = Math.min(w, h) * 0.35;
      const glowGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      glowGrad.addColorStop(0, `rgba(135,206,250,${glowAlpha.toFixed(3)})`);
      glowGrad.addColorStop(0.5, `rgba(74,111,217,${(glowAlpha * 0.5).toFixed(3)})`);
      glowGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glowGrad;
      ctx.fillRect(0, 0, w, h);
    }
  }

  _renderTitleMain(ctx, w, h, meta, tS) {
    const titleFadeAt = tS.titleFadeAt || 1200;
    const titleFadeDur = tS.titleFadeDur || 1200;
    if (this.t < titleFadeAt) return;

    const chars = Array.from(meta.titleMain || '星骸战纪');
    const fontSize = Math.max(48, Math.round(96 * Math.min(w / 1280, h / 720)));

    ctx.save();
    ctx.font = `700 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 测量总宽度 + 计算居中起始 X
    const tracking = fontSize * 0.04;
    const widths = chars.map(c => ctx.measureText(c).width + tracking);
    const totalWidth = widths.reduce((a, b) => a + b, 0) - tracking;
    const startX = (w - totalWidth) / 2;
    const baseline = h * 0.46;

    // 整体淡入 alpha
    const fadeT = clamp((this.t - titleFadeAt) / titleFadeDur, 0, 1);
    const alpha = easeOutExpo(fadeT);

    // 淡入时的轻微上浮（从下方 20px 浮到位）
    const yOffset = (1 - alpha) * 20;
    const y = baseline + yOffset;

    // 淡入过程中渐变色从暗到亮（前半段颜色偏暗，后半段饱和度提升）
    const colorBoost = clamp(fadeT * 1.3, 0, 1);

    // 横向渐变填充色
    const fillGrad = ctx.createLinearGradient(startX, 0, startX + totalWidth, 0);
    for (const stop of TITLE_GRADIENT_STOPS) {
      fillGrad.addColorStop(stop.offset, this._boostColor(stop.color, colorBoost));
    }

    // 横向渐变描边色
    const strokeGrad = ctx.createLinearGradient(startX, 0, startX + totalWidth, 0);
    for (const stop of STROKE_GRADIENT_STOPS) {
      strokeGrad.addColorStop(stop.offset, this._boostColor(stop.color, colorBoost));
    }

    // 外发光（随淡入增强；暗黑模式下更强）
    const glowColor = '#87cefa';  // 月光蓝
    const dm = getDarkMode();
    const darkBoost = this._isDark ? (dm.titleGlowBoost || 1.6) : 1.0;
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = (4 + 30 * alpha) * darkBoost;
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(1, fontSize * 0.04);

    // 用渐变描边：需要把 strokeStyle 设为 CanvasGradient
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = strokeGrad;

    // 逐字描边+填充（渐变是全局的横向坐标，所以需要先 translate 到正确位置）
    let x = startX;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      ctx.strokeText(ch, x, y);
      x += widths[i];
    }

    // 填充（关闭 shadow 避免填充也产生发光）
    ctx.shadowBlur = 0;
    ctx.fillStyle = fillGrad;
    x = startX;
    for (let i = 0; i < chars.length; i++) {
      ctx.fillText(chars[i], x, y);
      x += widths[i];
    }

    // 高光横扫：标题完全显示后，一道白色高光从左到右扫过
    this._renderShineSweep(ctx, w, h, tS, startX, y, totalWidth, fontSize, alpha);

    ctx.restore();
  }

  _renderShineSweep(ctx, w, h, tS, textX, textY, textW, fontSize, titleAlpha) {
    const sweepAt = tS.shineSweepAt || 2400;
    const sweepDur = tS.shineSweepDur || 300;
    if (this.t < sweepAt) return;
    const localT = clamp((this.t - sweepAt) / sweepDur, 0, 1);
    if (localT >= 1) return;

    // 扫光位置：从文字左边到右边
    const sweepX = textX + textW * localT;
    const sweepWidth = fontSize * 0.6;

    ctx.save();
    ctx.globalAlpha = titleAlpha * (1 - localT * 0.3);
    ctx.globalCompositeOperation = 'lighter';

    // 高光渐变（中心白，两侧透明）
    const grad = ctx.createLinearGradient(sweepX - sweepWidth, 0, sweepX + sweepWidth, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;

    // 只在文字区域绘制高光（用 clip 限制到文字行高区域）
    ctx.beginPath();
    ctx.rect(textX - 10, textY - fontSize * 1.1, textW + 20, fontSize * 1.5);
    ctx.clip();
    ctx.fillRect(sweepX - sweepWidth, textY - fontSize * 1.1, sweepWidth * 2, fontSize * 1.5);
    ctx.restore();
  }

  _renderTitleSub(ctx, w, h, meta, tS) {
    const subAt = tS.subtitleFadeAt || 2700;
    const subDur = tS.subtitleFadeDur || 400;
    if (this.t < subAt) return;
    const p = clamp((this.t - subAt) / subDur, 0, 1);
    const alpha = easeOutCubic(p);
    const yOffset = (1 - alpha) * 10;

    const chars = Array.from(meta.titleMain || '星骸战纪');
    const mainFs = Math.max(48, Math.round(96 * Math.min(w / 1280, h / 720)));
    const subFs = Math.max(22, Math.round(44 * Math.min(w / 1280, h / 720)));

    ctx.save();
    ctx.font = `700 ${mainFs}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';

    // 测量主标题宽度以确定副标题位置
    const tracking = mainFs * 0.04;
    let totalMainW = 0;
    for (const ch of chars) totalMainW += ctx.measureText(ch).width + tracking;
    totalMainW -= tracking;

    // 副标题居中于主标题下方
    const centerX = w / 2;
    const subY = h * 0.46 + mainFs * 0.75 + yOffset;

    ctx.globalAlpha = alpha;
    ctx.font = `500 ${subFs}px "PingFang SC", sans-serif`;
    ctx.shadowColor = '#a0c4ff';
    ctx.shadowBlur = 12;

    // 副标题也用渐变（月华银 → 纯白 → 冷月银蓝）
    const grad = ctx.createLinearGradient(centerX - 100, 0, centerX + 100, 0);
    grad.addColorStop(0, '#e8f4ff');
    grad.addColorStop(0.5, '#ffffff');
    grad.addColorStop(1, '#c0d8f0');
    ctx.fillStyle = grad;
    ctx.fillText(meta.titleSub || '：位面征途', centerX, subY);
    ctx.restore();
  }

  _renderStartPrompt(ctx, w, h, meta, tS) {
    const promptAt = tS.startPromptAt || 3100;
    if (this.t < promptAt) return;
    const fadeIn = clamp((this.t - promptAt) / 400, 0, 1);
    const cycleMs = 1400;
    const cT = (this._promptBlinkT % cycleMs) / cycleMs;
    const breath = 0.5 + 0.5 * Math.sin(cT * Math.PI * 2);
    const fs = Math.max(14, Math.round(22 * Math.min(w / 1280, h / 720)));

    ctx.save();
    ctx.globalAlpha = fadeIn;
    ctx.font = `300 ${fs}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 呼吸色：白 → 月光蓝渐变
    const grad = ctx.createLinearGradient(w / 2 - 80, 0, w / 2 + 80, 0);
    const t = breath;
    grad.addColorStop(0, `rgba(207,216,255,${(0.7 + t * 0.3).toFixed(2)})`);
    grad.addColorStop(0.5, `rgba(135,${Math.round(206 + t * 20)},${Math.round(250 + t * 5)},${(0.8 + t * 0.2).toFixed(2)})`);
    grad.addColorStop(1, `rgba(207,216,255,${(0.7 + t * 0.3).toFixed(2)})`);
    ctx.fillStyle = grad;
    ctx.shadowColor = breath > 0.5 ? '#87cefa' : '#a0c4ff';
    ctx.shadowBlur = 8 + breath * 16;
    ctx.fillText(meta.splashStartText || '按任意键开始', w / 2, h * 0.72);
    ctx.restore();
  }

  _renderSkippableHint(ctx, w, h, tS) {
    if (this.t < tS.skippableAt) return;
    const alpha = clamp((this.t - tS.skippableAt) / 400, 0, 1) * 0.5;
    const remain = Math.max(0, tS.autoJumpAt - this.t);
    const fs = Math.max(11, Math.round(13 * Math.min(w / 1280, h / 720)));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `400 ${fs}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#cfd8ff';
    const sec = (remain / 1000).toFixed(1);
    ctx.fillText(`自动进入 ${sec}s`, w - 28, h - 20);
    ctx.restore();
  }

  // ---- 工具 --------------------------------------------------------------

  /**
   * 颜色提亮：在淡入前半段，把颜色向暗色压（模拟从黑暗中浮现）。
   * @param {string} hex  #rrggbb 格式
   * @param {number} boost 0..1，1=原色，0=全黑
   */
  _boostColor(hex, boost) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const br = Math.round(r * boost);
    const bg = Math.round(g * boost);
    const bb = Math.round(b * boost);
    return `rgb(${br},${bg},${bb})`;
  }
}

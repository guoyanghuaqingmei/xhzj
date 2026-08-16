/**
 * UiKit.js
 * -----------------------------------------------------------------------------
 * 简易 Canvas UI 工具集。所有 UI 状态共用。
 * 提供按钮绘制、点击检测、面板绘制等基础能力。
 */

import { hexToRgba, lightenColor, clamp, easeOutCubic } from './utils.js?v=20260817_06';

/**
 * 简单按钮。
 */
export class Button {
  constructor(opts) {
    this.x = opts.x;
    this.y = opts.y;
    this.w = opts.w;
    this.h = opts.h;
    this.label = opts.label || '';
    this.color = opts.color || '#3498db';
    this.textColor = opts.textColor || '#fff';
    this.fontSize = opts.fontSize || 16;
    this.disabled = opts.disabled || false;
    this.onClick = opts.onClick || (() => {});
    this._hover = false;
    this._pressTime = 0;
  }

  hitTest(mx, my) {
    return mx >= this.x && mx <= this.x + this.w && my >= this.y && my <= this.y + this.h;
  }

  draw(ctx, t) {
    const press = this._pressTime > 0 ? Math.min(1, this._pressTime / 200) : 0;
    const scale = 1 - press * 0.05;

    ctx.save();
    ctx.translate(this.x + this.w / 2, this.y + this.h / 2);
    ctx.scale(scale, scale);
    ctx.translate(-this.w / 2, -this.h / 2);

    const baseColor = this.disabled ? '#555' : this.color;
    const bgColor = this._hover && !this.disabled ? lightenColor(baseColor, 0.2) : baseColor;

    // 背景
    ctx.fillStyle = this.disabled ? 'rgba(40,40,40,0.7)' : hexToRgba(bgColor, 0.85);
    this._roundRect(ctx, 0, 0, this.w, this.h, 8);
    ctx.fill();

    // 边框
    ctx.strokeStyle = this.disabled ? '#333' : lightenColor(baseColor, 0.4);
    ctx.lineWidth = this._hover && !this.disabled ? 2 : 1;
    this._roundRect(ctx, 0, 0, this.w, this.h, 8);
    ctx.stroke();

    // 文字
    ctx.fillStyle = this.disabled ? '#888' : this.textColor;
    ctx.font = `bold ${this.fontSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.label, this.w / 2, this.h / 2);

    ctx.restore();

    if (this._pressTime > 0) this._pressTime -= 16;
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  onMouseMove(mx, my) {
    this._hover = !this.disabled && this.hitTest(mx, my);
  }

  onMouseDown(mx, my) {
    if (!this.disabled && this.hitTest(mx, my)) {
      this._pressTime = 200;
      return true;
    }
    return false;
  }

  onMouseUp(mx, my) {
    if (!this.disabled && this.hitTest(mx, my)) {
      try {
        this.onClick();
      } catch (e) {
        console.error('[Button] onClick 异常：', e);
        // 紧急 fallback：任何按钮异常都尝试跳回主菜单，避免永久卡死
        try {
          if (window.__GAME__ && typeof window.__GAME__.emergency === 'function') {
            window.__GAME__.emergency();
          }
        } catch (_) { /* ignore */ }
      }
      return true;
    }
    return false;
  }
}

/**
 * 绘制面板背景。
 */
export function drawPanel(ctx, x, y, w, h, opts = {}) {
  const bg = opts.bg || 'rgba(20,25,45,0.92)';
  const border = opts.border || '#4a6fd9';
  const radius = opts.radius || 12;

  ctx.save();
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fill();

  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 绘制标题文字。
 */
export function drawTitle(ctx, text, x, y, opts = {}) {
  ctx.save();
  ctx.font = `bold ${opts.size || 32}px sans-serif`;
  ctx.textAlign = opts.align || 'center';
  ctx.textBaseline = opts.baseline || 'top';
  ctx.fillStyle = opts.color || '#fff';
  if (opts.glow) {
    ctx.shadowColor = opts.glow;
    ctx.shadowBlur = opts.glowSize || 20;
  }
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * 绘制进度条。
 */
export function drawBar(ctx, x, y, w, h, ratio, color, bgColor) {
  ratio = clamp(ratio, 0, 1);
  ctx.save();
  ctx.fillStyle = bgColor || '#1a1a2a';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * ratio, h);
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

/**
 * 将屏幕坐标转换为 logical 坐标。
 * 关键：必须与 main.js _frame 中的渲染 letterbox 算法完全一致，否则
 * 当浏览器视口比例 ≠ 16:9 时，Canvas 按钮的点击/悬停将整体偏移。
 *
 * 算法：按设计分辨率 1280×720 等比缩放（取较小维度）并居中，
 * 先减去 letterbox 黑边偏移再除以缩放比。
 */
export function screenToLogical(canvas, e) {
  const rect = canvas.getBoundingClientRect();
  // 设计分辨率（需与 config.json → designResolution 及 Game.logical 保持一致）
  const logicalW = 1280;
  const logicalH = 720;
  // CSS 像素域 letterbox（与 Canvas 像素域等价，比例一致）
  const scale = Math.min(rect.width / logicalW, rect.height / logicalH);
  const offX = (rect.width  - logicalW * scale) / 2;
  const offY = (rect.height - logicalH * scale) / 2;
  return {
    x: (e.clientX - rect.left - offX) / scale,
    y: (e.clientY - rect.top  - offY) / scale,
  };
}

/**
 * 暗黑模式检测。
 */
export function isDarkMode() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

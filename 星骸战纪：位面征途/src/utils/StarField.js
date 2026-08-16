/**
 * StarField.js
 * -----------------------------------------------------------------------------
 * 启动页/主菜单共用的「星空粒子流 + 极淡星座连线 + 三位面剪影虚化」背景。
 *
 * 设计对应：设计文档 §8.1 启动页 背景规格
 *   - 粒子数量：按屏幕面积等比缩放（基准 1280×720 = 220 粒）
 *   - 星座连线：每帧找 top-N 近邻（距离 < 130），细线 alpha ∝ 距离
 *   - 位面剪影：3 个椭圆柔光团，左→右依次代表 晨星之野/暮霭之渊/终焉之座
 *   - 淡入控制：外部传入 `fadeAlpha`（0→1，由调用方按 splashTimingMs 时间轴插值）
 *
 * 无外部依赖，纯 Canvas2D。
 */

export class StarField {
  /**
   * @param {object} opts
   * @param {number} opts.designW 设计基准宽度（默认 1280）
   * @param {number} opts.designH 设计基准高度（默认 720）
   * @param {number} [opts.extraDrift] 视差漂移系数（鼠标/触控移动时叠加，主菜单用）
   */
  constructor({ designW = 1280, designH = 720, extraDrift = 0 } = {}) {
    this.designW = designW;
    this.designH = designH;
    this.extraDrift = extraDrift;
    this.parallax = { x: 0, y: 0 };       // 鼠标视差偏移（-1..1）
    this.autoDriftT = 0;                   // 空闲自动呼吸
    this._lastW = 0;
    this._stars = [];
    this._planes = this._makePlaneSilhouettes();
  }

  // ---- 公开 API -----------------------------------------------------------

  /**
   * 自适应画布尺寸，当 canvas 逻辑尺寸变化时重生成粒子池。
   */
  resize(logicalW, logicalH) {
    if (this._lastW === logicalW) return;
    this._lastW = logicalW;
    const area = logicalW * logicalH;
    const baseArea = this.designW * this.designH;
    const count = Math.max(90, Math.round(220 * (area / baseArea)));
    this._stars = new Array(count).fill(0).map(() => this._makeStar(logicalW, logicalH));
    this._planes = this._makePlaneSilhouettes();
  }

  /**
   * 设置视差偏移（来自鼠标）。
   * @param {number} nx -1..1
   * @param {number} ny -1..1
   */
  setParallax(nx, ny) {
    this.parallax.x = nx;
    this.parallax.y = ny;
  }

  /**
   * 绘制整层星空背景。
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} logicalW  逻辑宽度（=canvas width）
   * @param {number} logicalH  逻辑高度
   * @param {number} dtMs      距上一帧毫秒
   * @param {number} fadeAlpha 0..1，启动页用的淡入系数
   */
  render(ctx, logicalW, logicalH, dtMs, fadeAlpha = 1) {
    if (this._lastW !== logicalW) this.resize(logicalW, logicalH);
    this.autoDriftT += dtMs * 0.00008;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, fadeAlpha));

    // 1) 位面剪影（最底层柔光团）
    this._drawPlaneSilhouettes(ctx, logicalW, logicalH);

    // 2) 星座连线（次底层）
    this._drawConstellation(ctx, logicalW, logicalH);

    // 3) 粒子 + 闪烁
    this._drawStars(ctx, logicalW, logicalH, dtMs);

    ctx.restore();
  }

  // ---- 内部实现 -----------------------------------------------------------

  _makeStar(w, h) {
    const depth = Math.random(); // 0=远层 / 1=近层（影响大小、速度、亮度）
    return {
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.35 + depth * 1.55,
      baseBright: 0.25 + depth * 0.75,
      twinkleSpeed: 0.001 + Math.random() * 0.003,
      twinklePhase: Math.random() * Math.PI * 2,
      depth,
    };
  }

  _makePlaneSilhouettes() {
    // 3 个位面：左 = 晨星之野（淡蓝绿）、中 = 暮霭之渊（淡青紫）、右 = 终焉之座（淡金红）
    return [
      { color: 'rgba(108,190,255,0.10)', offsetX: 0.16, offsetY: 0.55, rx: 0.28, ry: 0.35 },
      { color: 'rgba(170,140,255,0.11)', offsetX: 0.50, offsetY: 0.45, rx: 0.32, ry: 0.40 },
      { color: 'rgba(255,180,120,0.10)', offsetX: 0.84, offsetY: 0.58, rx: 0.30, ry: 0.42 },
    ];
  }

  _drawPlaneSilhouettes(ctx, w, h) {
    for (const p of this._planes) {
      const px = w * p.offsetX + this.parallax.x * (-18 * p.rx);
      const py = h * p.offsetY + Math.sin(this.autoDriftT + p.offsetX * 10) * 6;
      const rx = w * p.rx;
      const ry = h * p.ry;
      const grad = ctx.createRadialGradient(px, py, 0, px, py, Math.max(rx, ry));
      grad.addColorStop(0, p.color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawConstellation(ctx, w, h) {
    const stars = this._stars;
    const MAX_D = 130;
    const NEIGHBOR_LIMIT = 3;
    ctx.lineWidth = 1;
    for (let i = 0; i < stars.length; i++) {
      const a = stars[i];
      // 只对近层星 & 每 3 颗抽 1 颗画连线，控制性能
      if (a.depth < 0.55 || i % 3 !== 0) continue;
      const neigh = [];
      for (let j = 0; j < stars.length; j++) {
        if (i === j) continue;
        const b = stars[j];
        const dx = (a.x - b.x);
        const dy = (a.y - b.y);
        const d2 = dx * dx + dy * dy;
        if (d2 < MAX_D * MAX_D) neigh.push({ b, d: Math.sqrt(d2) });
      }
      neigh.sort((p, q) => p.d - q.d);
      const k = Math.min(NEIGHBOR_LIMIT, neigh.length);
      for (let n = 0; n < k; n++) {
        const t = 1 - neigh[n].d / MAX_D;
        const alpha = 0.05 + 0.13 * t;
        ctx.strokeStyle = `rgba(180,210,255,${alpha.toFixed(3)})`;
        ctx.beginPath();
        const ox = this.parallax.x * (a.depth * 14);
        const oy = this.parallax.y * (a.depth * 14);
        const apx = a.x + ox;
        const apy = a.y + oy;
        const bpx = neigh[n].b.x + this.parallax.x * (neigh[n].b.depth * 14);
        const bpy = neigh[n].b.y + this.parallax.y * (neigh[n].b.depth * 14);
        ctx.moveTo(apx, apy);
        ctx.lineTo(bpx, bpy);
        ctx.stroke();
      }
    }
  }

  _drawStars(ctx, w, h, dtMs) {
    for (const s of this._stars) {
      s.twinklePhase += s.twinkleSpeed * dtMs;
      // 循环漂移（星舟缓缓移动），按 depth 分层视差
      s.x += (0.003 + s.depth * 0.008);
      if (s.x > w + 2) s.x = -2;
      const ox = this.parallax.x * (s.depth * 18);
      const oy = this.parallax.y * (s.depth * 18)
               + Math.sin(this.autoDriftT * 3 + s.depth * 12) * (0.5 + s.depth * 1.2);
      const tw = 0.75 + 0.25 * Math.sin(s.twinklePhase);
      const a = Math.min(1, s.baseBright * tw);
      // 近层加个微光晕
      if (s.depth > 0.8) {
        const haloR = s.r * 3.2;
        const g = ctx.createRadialGradient(s.x + ox, s.y + oy, 0, s.x + ox, s.y + oy, haloR);
        g.addColorStop(0, `rgba(220,235,255,${(0.20 * a).toFixed(3)})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(s.x + ox, s.y + oy, haloR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = s.depth > 0.75
        ? `rgba(255,248,224,${a.toFixed(3)})`
        : `rgba(200,220,255,${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x + ox, s.y + oy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

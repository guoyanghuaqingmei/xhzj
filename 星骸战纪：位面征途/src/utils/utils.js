/**
 * utils.js
 * -----------------------------------------------------------------------------
 * 通用工具函数：随机数、数学运算、格式化、概率等。
 */

// ============ 随机数（可注入 seed，便于测试）============

export class Rng {
  constructor(seed = null) {
    this.seed = seed === null ? Math.floor(Math.random() * 1e9) : seed;
    this._state = this.seed >>> 0;
  }

  /** 返回 [0, 1) 区间伪随机数 */
  next() {
    // xorshift32
    this._state ^= this._state << 13;
    this._state ^= this._state >>> 17;
    this._state ^= this._state << 5;
    this._state >>>= 0;
    return this._state / 0xFFFFFFFF;
  }

  /** 返回 [min, max] 区间整数（含两端） */
  int(min, max) {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }

  /** 返回 [min, max) 区间浮点数 */
  float(min, max) {
    return this.next() * (max - min) + min;
  }

  /** 概率判定 */
  chance(p) {
    return this.next() < p;
  }

  /** 从数组中随机选一个 */
  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }

  /** 洗牌（Fisher-Yates） */
  shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** 加权随机选一个：items=[{...weight}] */
  weightedPick(items, weightFn = x => x.weight) {
    const total = items.reduce((s, x) => s + Math.max(0, weightFn(x)), 0);
    if (total <= 0) return items[0];
    let r = this.next() * total;
    for (const it of items) {
      r -= Math.max(0, weightFn(it));
      if (r < 0) return it;
    }
    return items[items.length - 1];
  }
}

// 全局默认 RNG
export const rng = new Rng();

// ============ 数学 ============

export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const round = v => Math.round(v);
export const floor = v => Math.floor(v);
export const ceil = v => Math.ceil(v);

// ============ 缓动函数 ============

export const easeLinear = t => t;
export const easeInQuad = t => t * t;
export const easeOutQuad = t => t * (2 - t);
export const easeInOutQuad = t => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
export const easeInCubic = t => t * t * t;
export const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
export const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const easeOutBack = t => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
export const easeOutElastic = t => {
  const c4 = (2 * Math.PI) / 3;
  if (t === 0) return 0;
  if (t === 1) return 1;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
};

// ============ 格式化 ============

export function formatNumber(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(Math.round(n));
}

export function formatPercent(p, digits = 0) {
  return (p * 100).toFixed(digits) + '%';
}

// ============ 颜色工具 ============

export function hexToRgba(hex, alpha = 1) {
  const m = hex.replace('#', '').match(/.{2}/g);
  if (!m || m.length < 3) return `rgba(255,255,255,${alpha})`;
  const [r, g, b] = m.map(x => parseInt(x, 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

export function lightenColor(hex, amount = 0.2) {
  const m = hex.replace('#', '').match(/.{2}/g);
  if (!m || m.length < 3) return hex;
  const [r, g, b] = m.map(x => parseInt(x, 16));
  const lr = Math.min(255, Math.round(r + (255 - r) * amount));
  const lg = Math.min(255, Math.round(g + (255 - g) * amount));
  const lb = Math.min(255, Math.round(b + (255 - b) * amount));
  return `#${lr.toString(16).padStart(2, '0')}${lg.toString(16).padStart(2, '0')}${lb.toString(16).padStart(2, '0')}`;
}

// ============ 时间 ============

export function now() { return performance.now(); }
export function tsSeconds() { return Math.floor(Date.now() / 1000); }

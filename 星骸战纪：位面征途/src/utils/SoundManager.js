/**
 * SoundManager.js
 * -----------------------------------------------------------------------------
 * WebAudio 合成式音效系统（无需外部音频资源）。
 *
 * 覆盖战斗中全部关键音效：
 *   - basic       普攻（短促尖响）
 *   - skill       战技（中等响度，带前奏）
 *   - ultimate    终结技（厚重爆炸声+上升音）
 *   - hit         受击（闷响）
 *   - crit        暴击（金属爆响）
 *   - kill        击杀（坠落音）
 *   - break_fx    击破 / 韧性被打碎（玻璃裂碎）
 *   - heal        治疗（清亮琶音）
 *   - shield      护盾（共鸣音）
 *   - enemy_attack 敌人攻击（低频轰击）
 *   - boss_warn   Boss 蓄力/警告
 *   - victory     胜利
 *   - defeat      失败
 *   - click       按钮点击
 *
 * 特性：
 *   - 单例模式，首次播放时懒加载 AudioContext
 *   - 用户交互前浏览器不允许播放：自动在首次 pointerdown 时 unlock
 *   - 音量分级（masterVolume）防止过大
 *   - 节流：相同音效 < 40ms 内重复触发会被合并
 */

class _SoundManager {
  constructor() {
    this.ctx = null;
    this.masterVolume = 0.5;
    this._lastPlay = {}; // 节流
    this._unlockBounded = null;
    this._muted = false;
  }

  _ensureCtx() {
    if (this.ctx) return this.ctx;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      // 浏览器解锁（用户首次点击）
      this._unlockBounded = () => {
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      };
      window.addEventListener('pointerdown', this._unlockBounded, { once: true });
      window.addEventListener('keydown', this._unlockBounded, { once: true });
    } catch (_) {
      return null;
    }
    return this.ctx;
  }

  setVolume(v) { this.masterVolume = Math.max(0, Math.min(1, v)); }
  setMuted(m) { this._muted = !!m; }
  toggleMute() { this._muted = !this._muted; return this._muted; }

  /**
   * 通用播放函数。
   * @param {string} name - 音效名（用于节流）
   * @param {(ctx, now) => void} fn - 实际合成逻辑
   * @param {number} throttleMs - 同名音效最小间隔（毫秒）
   */
  play(name, fn, throttleMs = 40) {
    if (this._muted) return;
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime || 0;
    // 节流
    if (this._lastPlay[name] != null && now * 1000 - this._lastPlay[name] < throttleMs) return;
    this._lastPlay[name] = now * 1000;

    const master = ctx.createGain();
    master.gain.value = this.masterVolume;
    master.connect(ctx.destination);
    try {
      fn(ctx, now, master);
    } catch (e) { /* 合成出错静默忽略 */ }
  }

  // ============ 工具：创建一个带 ADSR 包络的振荡器 ============
  _osc(ctx, now, type, freq, { dur = 0.25, gain = 0.3, attack = 0.01, decay = 0.08, sustain = 0.35, release = 0.12, freqEnd = null, dest } = {}) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd != null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), now + dur);

    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(gain, now + attack);
    g.gain.linearRampToValueAtTime(gain * sustain, now + attack + decay);
    g.gain.linearRampToValueAtTime(0, now + dur + release);

    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + dur + release + 0.02);
  }

  // ============ 工具：白噪声脉冲（用于暴击/击破/受击）============
  _noise(ctx, now, { dur = 0.2, gain = 0.3, bandpassFreq = 800, bandpassQ = 1.2, dest }) {
    const bufferSize = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = bandpassFreq;
    filter.Q.value = bandpassQ;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(filter); filter.connect(g); g.connect(dest);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  // ============ 工具：低沉轰鸣（炮弹 / 终结技）============
  _boom(ctx, now, { dur = 0.45, gain = 0.4, startFreq = 220, endFreq = 40, dest }) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), now + dur);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g); g.connect(dest);
    osc.start(now); osc.stop(now + dur + 0.02);

    // 附加噪声壳
    this._noise(ctx, now, { dur: dur * 0.6, gain: gain * 0.6, bandpassFreq: 180, bandpassQ: 0.7, dest });
  }

  // ============ 具体音效 ============
  basic(school = 'direct') {
    this.play('basic', (ctx, now, dest) => {
      const map = {
        direct:  { freq: 880, end: 520, type: 'triangle', gain: 0.28, dur: 0.15 },
        break:   { freq: 1200, end: 700, type: 'square', gain: 0.22, dur: 0.13 },
        dot:     { freq: 560, end: 320, type: 'sine', gain: 0.26, dur: 0.17 },
        heal:    { freq: 660, end: 880, type: 'sine', gain: 0.22, dur: 0.15 },
        shield:  { freq: 520, end: 520, type: 'sine', gain: 0.22, dur: 0.14 },
      };
      const c = map[school] || map.direct;
      this._osc(ctx, now, c.type, c.freq, { dur: c.dur, gain: c.gain, freqEnd: c.end, dest });
      // 轻微"点击"噪声
      this._noise(ctx, now, { dur: 0.05, gain: 0.1, bandpassFreq: 2000, bandpassQ: 1.5, dest });
    }, 25);
  }

  skill(school = 'direct') {
    this.play('skill_' + school, (ctx, now, dest) => {
      if (school === 'direct') {
        // 火焰呼啸：上升 + 噪声
        this._osc(ctx, now, 'sawtooth', 160, { dur: 0.35, gain: 0.3, freqEnd: 760, attack: 0.02, release: 0.2, dest });
        this._noise(ctx, now, { dur: 0.3, gain: 0.22, bandpassFreq: 1200, bandpassQ: 0.8, dest });
      } else if (school === 'break') {
        // 电击：方波扫频 + 白噪
        this._osc(ctx, now, 'square', 300, { dur: 0.3, gain: 0.28, freqEnd: 1400, dest });
        this._noise(ctx, now, { dur: 0.25, gain: 0.28, bandpassFreq: 3000, bandpassQ: 0.6, dest });
      } else if (school === 'dot') {
        // 毒雾：低频 sin + 共振
        this._osc(ctx, now, 'sine', 220, { dur: 0.4, gain: 0.3, freqEnd: 320, dest });
        this._osc(ctx, now + 0.05, 'sine', 330, { dur: 0.35, gain: 0.18, freqEnd: 220, dest });
      } else if (school === 'heal') {
        // 治疗：大三和弦上行琶音
        [0, 0.08, 0.16].forEach((off, i) => {
          const freqs = [523.25, 659.25, 783.99]; // C5 E5 G5
          this._osc(ctx, now + off, 'sine', freqs[i], { dur: 0.35, gain: 0.26, release: 0.2, dest });
        });
      } else if (school === 'shield') {
        // 护盾：钟声 + 持续音
        this._osc(ctx, now, 'sine', 880, { dur: 0.5, gain: 0.28, freqEnd: 880, release: 0.3, dest });
        this._osc(ctx, now + 0.05, 'sine', 1320, { dur: 0.4, gain: 0.16, freqEnd: 1320, release: 0.25, dest });
      } else {
        this._osc(ctx, now, 'triangle', 440, { dur: 0.3, gain: 0.28, freqEnd: 220, dest });
      }
    }, 50);
  }

  ultimate(school = 'direct') {
    this.play('ultimate_' + school, (ctx, now, dest) => {
      // 所有流派共用：厚重低频爆炸作为"开场"
      this._boom(ctx, now, { dur: 0.55, gain: 0.45, startFreq: 180, endFreq: 30, dest });
      // 上升音
      this._osc(ctx, now, 'sawtooth', 110, { dur: 0.55, gain: 0.3, freqEnd: 990, attack: 0.03, release: 0.2, dest });
      // 流派特色
      setTimeout(() => {}, 0);
      if (school === 'direct') {
        this._noise(ctx, now + 0.15, { dur: 0.5, gain: 0.35, bandpassFreq: 900, bandpassQ: 0.8, dest });
      } else if (school === 'break') {
        for (let i = 0; i < 3; i++) {
          this._noise(ctx, now + 0.12 + i * 0.08, { dur: 0.2, gain: 0.3, bandpassFreq: 2000 + i * 300, bandpassQ: 0.6, dest });
        }
      } else if (school === 'dot') {
        this._osc(ctx, now + 0.1, 'sine', 220, { dur: 0.6, gain: 0.3, freqEnd: 110, dest });
      } else if (school === 'heal') {
        // 清洁大三和弦
        [0, 0.1, 0.2].forEach((off, i) => {
          const freqs = [523.25, 659.25, 783.99, 1046.50];
          this._osc(ctx, now + off, 'triangle', freqs[i], { dur: 0.7, gain: 0.28, release: 0.3, dest });
          this._osc(ctx, now + off + 0.03, 'sine', freqs[i + 1], { dur: 0.65, gain: 0.2, release: 0.3, dest });
        });
      } else if (school === 'shield') {
        for (let i = 0; i < 4; i++) {
          this._osc(ctx, now + i * 0.12, 'triangle', 440 + i * 110, { dur: 0.5, gain: 0.26, release: 0.25, dest });
        }
      }
    }, 80);
  }

  hit(amount = 1) {
    this.play('hit', (ctx, now, dest) => {
      const rough = amount >= 300 ? 0.5 : 0.22;
      const freq = amount >= 200 ? 240 : 400;
      this._noise(ctx, now, { dur: 0.12, gain: rough, bandpassFreq: freq, bandpassQ: 0.8, dest });
      this._osc(ctx, now, 'sine', freq * 0.5, { dur: 0.08, gain: rough * 0.6, freqEnd: 60, dest });
    }, 20);
  }

  crit() {
    this.play('crit', (ctx, now, dest) => {
      // 金属爆响：高频方波 + 尖锐噪声
      this._osc(ctx, now, 'square', 1200, { dur: 0.2, gain: 0.32, freqEnd: 300, attack: 0.005, release: 0.12, dest });
      this._noise(ctx, now, { dur: 0.18, gain: 0.3, bandpassFreq: 4000, bandpassQ: 0.5, dest });
      // 轻微 "叮"
      this._osc(ctx, now + 0.02, 'triangle', 2000, { dur: 0.25, gain: 0.18, freqEnd: 1400, dest });
    }, 50);
  }

  kill() {
    this.play('kill', (ctx, now, dest) => {
      this._osc(ctx, now, 'sawtooth', 440, { dur: 0.35, gain: 0.28, freqEnd: 80, release: 0.18, dest });
      this._noise(ctx, now + 0.05, { dur: 0.28, gain: 0.22, bandpassFreq: 500, bandpassQ: 1.0, dest });
    }, 60);
  }

  break_fx() {
    this.play('break', (ctx, now, dest) => {
      // 玻璃碎裂：脉冲白噪声 + 极短方波"叮"
      const bufferSize = Math.floor(ctx.sampleRate * 0.4);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        const dec = 1 - i / bufferSize;
        data[i] = (Math.random() * 2 - 1) * (dec * dec);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1500;
      const g = ctx.createGain();
      g.gain.value = 0.35;
      src.connect(hp); hp.connect(g); g.connect(dest);
      src.start(now); src.stop(now + 0.42);
      // "叮"
      this._osc(ctx, now, 'triangle', 2400, { dur: 0.3, gain: 0.22, freqEnd: 800, dest });
    }, 80);
  }

  heal() {
    this.play('heal', (ctx, now, dest) => {
      [0, 0.08, 0.16].forEach((off, i) => {
        const freqs = [659.25, 783.99, 1046.50]; // E5 G5 C6
        this._osc(ctx, now + off, 'triangle', freqs[i], { dur: 0.4, gain: 0.24, release: 0.25, dest });
      });
    }, 50);
  }

  shield() {
    this.play('shield', (ctx, now, dest) => {
      // 共鸣：两个接近频率的正弦产生拍音
      this._osc(ctx, now, 'sine', 440, { dur: 0.6, gain: 0.28, freqEnd: 440, release: 0.3, dest });
      this._osc(ctx, now, 'sine', 457, { dur: 0.6, gain: 0.22, freqEnd: 457, release: 0.3, dest });
      this._noise(ctx, now, { dur: 0.1, gain: 0.18, bandpassFreq: 800, bandpassQ: 1.0, dest });
    }, 60);
  }

  enemy_attack(kind = 'normal') {
    this.play('enemy_attack_' + kind, (ctx, now, dest) => {
      if (kind === 'boss') {
        // BOSS：双重低频炮
        this._boom(ctx, now, { dur: 0.7, gain: 0.5, startFreq: 140, endFreq: 25, dest });
        this._osc(ctx, now + 0.08, 'sawtooth', 110, { dur: 0.5, gain: 0.28, freqEnd: 60, dest });
      } else if (kind === 'elite') {
        // 精英：中等轰鸣 + 噪声
        this._boom(ctx, now, { dur: 0.5, gain: 0.4, startFreq: 180, endFreq: 40, dest });
      } else {
        // 普通：短促炮弹声
        this._boom(ctx, now, { dur: 0.35, gain: 0.32, startFreq: 220, endFreq: 60, dest });
      }
    }, 40);
  }

  boss_warn() {
    this.play('boss_warn', (ctx, now, dest) => {
      // 连续"嘟-嘟-"
      [0, 0.35, 0.7].forEach((off) => {
        this._osc(ctx, now + off, 'square', 440, { dur: 0.2, gain: 0.3, freqEnd: 440, dest });
      });
    }, 100);
  }

  victory() {
    this.play('victory', (ctx, now, dest) => {
      const notes = [523.25, 659.25, 783.99, 1046.50]; // C E G C
      notes.forEach((f, i) => {
        this._osc(ctx, now + i * 0.1, 'triangle', f, { dur: 0.45, gain: 0.28, release: 0.2, dest });
        this._osc(ctx, now + i * 0.1, 'sine', f * 2, { dur: 0.4, gain: 0.14, release: 0.2, dest });
      });
    }, 200);
  }

  defeat() {
    this.play('defeat', (ctx, now, dest) => {
      const notes = [392, 349.23, 311.13, 261.63]; // G F Eb C 下行
      notes.forEach((f, i) => {
        this._osc(ctx, now + i * 0.14, 'triangle', f, { dur: 0.45, gain: 0.26, release: 0.25, dest });
      });
    }, 200);
  }

  click() {
    this.play('click', (ctx, now, dest) => {
      this._osc(ctx, now, 'square', 1200, { dur: 0.04, gain: 0.15, freqEnd: 600, attack: 0.001, dest });
    }, 15);
  }
}

export const SoundManager = new _SoundManager();
export default SoundManager;

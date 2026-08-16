/**
 * DifficultySelectState.js
 * -----------------------------------------------------------------------------
 * 难度选择状态。对应设计文档 §8.3 / §2.5。
 *
 * 5 个难度卡片：简单 / 普通 / 困难 / 噩梦 / 炼狱
 * 每张卡片显示：
 *   - 难度名
 *   - PilotHP 初始值（90/80/70/60/50）
 *   - 敌人 HP/ATK 缩放（0.65/1.0/1.45/2.0/2.75）
 *   - 敌人修饰器数量（0/1/2/3/4）
 *   - 玩家减益数量（0/0/1/2/3）
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { Button, drawPanel, drawTitle, drawBar, screenToLogical } from '../utils/UiKit.js?v=20260817_06';
import { getDifficulty } from '../core/configLoader.js?v=20260817_06';

const DIFFICULTY_INFO = [
  // 颜色：简单灰、普通绿、困难蓝、噩梦紫、炼狱金
  { key: 'easy',      name: '简单',   color: '#95a5a6', desc: '新手友好：血量伤害六成五，无修饰器' },
  { key: 'normal',    name: '普通',   color: '#2ecc71', desc: '标准体验：1 个敌人修饰器，无玩家减益' },
  { key: 'hard',      name: '困难',   color: '#3498db', desc: '强化压力：2 敌修饰 + 1 玩家减益' },
  { key: 'nightmare', name: '噩梦',   color: '#9b59b6', desc: '硬核挑战：3 敌修饰 + 2 玩家减益' },
  { key: 'inferno',   name: '炼狱',   color: '#f1c40f', desc: '极限挑战：4 敌修饰 + 3 玩家减益' },
];

export class DifficultySelectState extends GameState {
  constructor() {
    super();
    this.buttons = [];
    this._mouseBound = false;
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
  }

  enter(ctx, done, payload, gameCtx) {
    super.enter(ctx, done, payload, gameCtx);
    this.run = payload?.run;
    this._buildButtons();
    if (!this._mouseBound) {
      const canvas = ctx.canvas;
      canvas.addEventListener('mousemove', this._onMouseMove);
      canvas.addEventListener('mousedown', this._onMouseDown);
      canvas.addEventListener('mouseup', this._onMouseUp);
      this._mouseBound = true;
    }
  }

  exit() {
    if (this._mouseBound) {
      const canvas = this.ctx.canvas;
      canvas.removeEventListener('mousemove', this._onMouseMove);
      canvas.removeEventListener('mousedown', this._onMouseDown);
      canvas.removeEventListener('mouseup', this._onMouseUp);
      this._mouseBound = false;
    }
  }

  _buildButtons() {
    this.buttons = [];
    const cardW = 200, cardH = 320, gap = 20;
    const totalW = DIFFICULTY_INFO.length * cardW + (DIFFICULTY_INFO.length - 1) * gap;
    const startX = (1280 - totalW) / 2;
    const y = 220;

    for (let i = 0; i < DIFFICULTY_INFO.length; i++) {
      const info = DIFFICULTY_INFO[i];
      const x = startX + i * (cardW + gap);
      const btn = new Button({
        x, y, w: cardW, h: cardH,
        label: '', color: info.color, fontSize: 18,
        onClick: () => this._selectDifficulty(info.key),
      });
      btn.info = info;
      this.buttons.push(btn);
    }

    // 返回按钮
    this.buttons.push(new Button({
      x: 40, y: 640, w: 120, h: 40,
      label: '← 返回', color: '#7f8c8d',
      onClick: () => this.done('main_menu'),
    }));
  }

  _selectDifficulty(key) {
    this.done('tank_select', { difficulty: key, run: this.run });
  }

  _onMouseMove(e) {
    const { x, y } = screenToLogical(this.ctx.canvas, e);
    for (const b of this.buttons) b.onMouseMove(x, y);
  }

  _onMouseDown(e) {
    const { x, y } = screenToLogical(this.ctx.canvas, e);
    for (const b of this.buttons) b.onMouseDown(x, y);
  }

  _onMouseUp(e) {
    const { x, y } = screenToLogical(this.ctx.canvas, e);
    for (const b of this.buttons) b.onMouseUp(x, y);
  }

  render(ctx, w, h) {
    // 背景
    ctx.fillStyle = '#0a0d2a';
    ctx.fillRect(0, 0, w, h);

    // 标题
    drawTitle(ctx, '选择难度', w / 2, 80, { size: 36, color: '#87cefa', glow: '#4a6fd9' });
    drawTitle(ctx, '难度决定敌人强度与玩家减益', w / 2, 140, { size: 16, color: '#aaa' });

    // 难度卡片
    const diffCfg = getDifficulty();
    for (const btn of this.buttons) {
      if (!btn.info) { btn.draw(ctx, this.t); continue; }
      const info = btn.info;
      const level = diffCfg.levels[info.key];

      // === 卡片绘制：白字在上，主题色仅用于边框 / 顶部色条 / hover淡叠加 ===
      ctx.save();

      // 1. 按压动画（缩放 + 位移，保持与 Button 一致的按压手感）
      const press = btn._pressTime > 0 ? Math.min(1, btn._pressTime / 200) : 0;
      const scale = 1 - press * 0.05;
      const cx = btn.x + btn.w / 2;
      const cy = btn.y + btn.h / 2;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);

      // 2. 卡片底色（深色半透明）
      drawPanel(ctx, btn.x, btn.y, btn.w, btn.h, {
        bg: 'rgba(18,22,40,0.96)',
        border: btn._hover ? info.color : 'rgba(80,95,140,0.85)',
      });

      // 3. 顶部主题色装饰条（柔和的色彩标识，不盖文字）
      ctx.fillStyle = info.color;
      ctx.globalAlpha = 0.75;
      ctx.fillRect(btn.x + 1, btn.y + 1, btn.w - 2, 4);
      ctx.globalAlpha = 1;

      // 4. Hover 时淡色叠加（12% 透明度，保证白字可读）
      if (btn._hover) {
        ctx.fillStyle = info.color;
        ctx.globalAlpha = 0.12;
        ctx.fillRect(btn.x + 2, btn.y + 6, btn.w - 4, btn.h - 8);
        ctx.globalAlpha = 1;
      }

      // 5. 难度名：白字 + 主题色外发光（既清晰又带主题色彩标识）
      drawTitle(ctx, info.name, btn.x + btn.w / 2, btn.y + 20, {
        size: 24, color: '#ffffff', glow: info.color, glowSize: 16,
      });

      // 6. 内容区：统一白字，对比度拉满
      ctx.fillStyle = '#ffffff';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'left';

      // PilotHP
      ctx.fillText(`驾驶员生命：${level.pilotHpStart}`, btn.x + 16, btn.y + 70);
      drawBar(ctx, btn.x + 16, btn.y + 90, btn.w - 32, 8, level.pilotHpStart / 100, '#e74c3c', '#3a1010');

      // 敌人缩放
      ctx.fillText(`敌人 HP：×${level.hpScaling.toFixed(2)}`, btn.x + 16, btn.y + 115);
      ctx.fillText(`敌人 ATK：×${level.atkScaling.toFixed(2)}`, btn.x + 16, btn.y + 135);

      // 修饰器
      ctx.fillText(`敌人修饰器：${level.enemyModifierCount}`, btn.x + 16, btn.y + 165);
      ctx.fillText(`玩家减益：${level.playerModifierCount}`, btn.x + 16, btn.y + 185);

      // 描述：浅白（不抢主信息）
      ctx.fillStyle = '#e6e9f2';
      ctx.font = '12px sans-serif';
      this._wrapText(ctx, info.desc, btn.x + 16, btn.y + 220, btn.w - 32, 18);

      ctx.restore();

      // 按压时间递减（因为不再调用 btn.draw，需手动处理）
      if (btn._pressTime > 0) btn._pressTime -= 16;
    }
  }

  _wrapText(ctx, text, x, y, maxW, lineH) {
    const chars = text.split('');
    let line = '';
    let curY = y;
    for (const ch of chars) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxW) {
        ctx.fillText(line, x, curY);
        line = ch;
        curY += lineH;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, x, curY);
  }
}

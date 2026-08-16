/**
 * LevelDetailState.js
 * -----------------------------------------------------------------------------
 * 等级详情页状态。对应设计文档 §8.10 等级详情页。
 *
 * 显示：
 *   1. 当前账号等级 + 经验进度条
 *   2. 10 个里程碑格子（L10/20/.../100），已解锁高亮
 *   3. 统计面板（累计经验/总场次等）
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { Button, drawPanel, drawTitle, drawBar, screenToLogical } from '../utils/UiKit.js?v=20260817_06';
import { LevelSystem, expRequiredForNextLevel, cumulativeExpForLevel } from '../core/LevelSystem.js?v=20260817_06';

export class LevelDetailState extends GameState {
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
    this.levelSystem = new LevelSystem(this.save);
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
    this.buttons.push(new Button({
      x: 40, y: 640, w: 120, h: 40,
      label: '← 返回', color: '#7f8c8d',
      onClick: () => this.done('main_menu'),
    }));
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
    ctx.fillStyle = '#0a0d2a';
    ctx.fillRect(0, 0, w, h);

    const lv = this.levelSystem;
    drawTitle(ctx, '账号等级', w / 2, 40, { size: 32, color: '#87cefa', glow: '#4a6fd9' });

    // 等级 + 进度
    drawTitle(ctx, `Lv. ${lv.level}`, w / 2, 90, { size: 48, color: '#fff', glow: '#87cefa' });
    if (lv.level < lv.levelMax) {
      drawTitle(ctx, `${lv.exp} / ${lv.expToNext} EXP`, w / 2, 160, { size: 16, color: '#aaa' });
      drawBar(ctx, w / 2 - 250, 180, 500, 16, lv.progress, '#87cefa', '#1a1a2a');
    } else {
      drawTitle(ctx, '已满级', w / 2, 160, { size: 18, color: '#f1c40f' });
    }

    // 里程碑格子
    drawTitle(ctx, '里程碑奖励', w / 2, 230, { size: 20, color: '#aaa' });

    const milestones = [
      { level: 10,  name: '初心护盾',   desc: '开局护盾 +20' },
      { level: 20,  name: '强韧体魄',   desc: 'BattleHP +30' },
      { level: 30,  name: '充沛战意',   desc: '开局 SP +1' },
      { level: 40,  name: '精准打击',   desc: 'ATK ×1.10' },
      { level: 50,  name: '蓄势待发',   desc: '开局能量 +30' },
      { level: 60,  name: '致命之眼',   desc: '暴击率 +10%' },
      { level: 70,  name: '疾风疾走',   desc: 'SPD ×1.10' },
      { level: 80,  name: '破甲专精',   desc: '削韧 ×1.20' },
      { level: 90,  name: '残忍收割',   desc: '暴击伤害 +50%' },
      { level: 100, name: '不死意志',   desc: '名刀充能 +1' },
    ];

    const cellW = 110, cellH = 130, gap = 8;
    const totalW = milestones.length * cellW + (milestones.length - 1) * gap;
    const startX = (1280 - totalW) / 2;
    const y = 270;

    // 里程碑格子内文字全部使用 textBaseline='top'，和 drawTitle 保持一致
    // 避免 alphabetic baseline 造成文字实际落点偏下、出框
    ctx.textBaseline = 'top';

    for (let i = 0; i < milestones.length; i++) {
      const m = milestones[i];
      const x = startX + i * (cellW + gap);
      const unlocked = lv.level >= m.level;
      // 文字统一左边距，整体左移后视觉更整齐
      const padX = 12;

      drawPanel(ctx, x, y, cellW, cellH, {
        bg: unlocked ? 'rgba(40,80,160,0.95)' : 'rgba(20,20,30,0.7)',
        border: unlocked ? '#87cefa' : '#2a2a3a',
      });

      // 已解锁标记：右上角 ✓（先画，避免被文字覆盖）
      if (unlocked) {
        ctx.fillStyle = '#27ae60';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('✓', x + cellW - 10, y + 10);
      }

      // 等级数字（左对齐）
      ctx.fillStyle = unlocked ? '#87cefa' : '#555';
      ctx.font = 'bold 20px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`Lv.${m.level}`, x + padX, y + 16);

      // 名称（左对齐，和 Lv 同左起始线）
      ctx.fillStyle = unlocked ? '#ffffff' : '#666';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(m.name, x + padX, y + 46);

      // 描述（左对齐，和 Lv 同左起始线，行高 14 均匀排布）
      ctx.fillStyle = unlocked ? '#e6e9f2' : '#555';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'left';
      this._wrapText(ctx, m.desc, x + padX, y + 72, cellW - padX - 8, 14);
    }

    // 恢复默认 baseline，避免影响其他 Canvas 状态的后续渲染
    ctx.textBaseline = 'alphabetic';

    // 统计
    drawTitle(ctx, '统计', w / 2, 430, { size: 18, color: '#aaa' });
    ctx.fillStyle = '#fff';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`累计经验：${lv.totalExp}`, 300, 470);
    ctx.fillText(`当前等级：${lv.level}`, 300, 495);
    ctx.fillText(`升级所需：${lv.level < lv.levelMax ? lv.expToNext : '—'}`, 300, 520);
    ctx.fillText(`满级：${lv.levelMax}`, 300, 545);

    for (const btn of this.buttons) btn.draw(ctx, this.t);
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

/**
 * AchievementState.js
 * -----------------------------------------------------------------------------
 * 成就页面状态。对应设计文档 §16 成就系统 / §8.8 成就页面。
 *
 * 显示所有成就（已解锁/未解锁），统计进度。
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { Button, drawPanel, drawTitle, drawBar, screenToLogical } from '../utils/UiKit.js?v=20260817_06';
import { getAchievement } from '../core/configLoader.js?v=20260817_06';

// 成就定义（设计文档 §16，占位实现）
const ACHIEVEMENTS = [
  { id: 'first_battle',   name: '初战告捷',   desc: '完成第一场战斗',           rarity: 'common' },
  { id: 'first_boss',     name: '弑星者',     desc: '击败第一位面 Boss',         rarity: 'rare' },
  { id: 'plane1_clear',   name: '晨星征服者', desc: '通关位面 1',                rarity: 'rare' },
  { id: 'plane2_clear',   name: '暮霭穿行者', desc: '通关位面 2',                rarity: 'epic' },
  { id: 'plane3_clear',   name: '终焉织者',   desc: '通关位面 3（全通关）',       rarity: 'epic' },
  { id: 'no_name_saber',  name: '未尝一败',   desc: '整局未触发名刀',             rarity: 'epic' },
  { id: 'all_tanks',      name: '全能驾驶员', desc: '使用过所有 5 辆坦克',         rarity: 'rare' },
  { id: 'max_coins',      name: '财富自由',   desc: '持有 99 金币',              rarity: 'common' },
  { id: 'speedrun',       name: '极速通关',   desc: '2 小时内全通关',             rarity: 'epic' },
  { id: 'inferno_clear',  name: '炼狱征服者', desc: '在炼狱难度下全通关',          rarity: 'epic' },
];

const RARITY_COLOR = {
  common: '#95a5a6',
  rare:   '#f1c40f',
  epic:   '#9b59b6',
};

export class AchievementState extends GameState {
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
    this.achData = this.save?.loadAchievements() || { unlocked: [], stats: {} };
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

    drawTitle(ctx, '成就', w / 2, 40, { size: 32, color: '#f1c40f', glow: '#f1c40f' });

    const unlocked = this.achData.unlocked || [];
    const total = ACHIEVEMENTS.length;
    drawTitle(ctx, `已解锁 ${unlocked.length} / ${total}`, w / 2, 90, { size: 18, color: '#aaa' });
    drawBar(ctx, w / 2 - 200, 120, 400, 12, unlocked.length / total, '#f1c40f', '#1a1a2a');

    // 成就列表（2 列）
    const colW = 580, rowH = 70, gap = 10;
    const startX = (1280 - colW * 2 - gap) / 2;
    const startY = 160;

    for (let i = 0; i < ACHIEVEMENTS.length; i++) {
      const ach = ACHIEVEMENTS[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = startX + col * (colW + gap);
      const y = startY + row * (rowH + gap);
      const isUnlocked = unlocked.includes(ach.id);

      drawPanel(ctx, x, y, colW, rowH, {
        bg: isUnlocked ? 'rgba(40,50,80,0.95)' : 'rgba(20,20,30,0.7)',
        border: isUnlocked ? RARITY_COLOR[ach.rarity] : '#2a2a3a',
      });

      // 稀有度色条
      ctx.fillStyle = RARITY_COLOR[ach.rarity];
      ctx.fillRect(x, y, 4, rowH);

      // 名称
      ctx.fillStyle = isUnlocked ? '#fff' : '#666';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(ach.name, x + 16, y + 24);

      // 描述
      ctx.fillStyle = isUnlocked ? '#ddd' : '#555';
      ctx.font = '13px sans-serif';
      ctx.fillText(ach.desc, x + 16, y + 48);

      // 状态
      ctx.textAlign = 'right';
      ctx.fillStyle = isUnlocked ? '#27ae60' : '#555';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(isUnlocked ? '✓ 已解锁' : '未解锁', x + colW - 16, y + 32);
    }

    for (const btn of this.buttons) btn.draw(ctx, this.t);
  }
}

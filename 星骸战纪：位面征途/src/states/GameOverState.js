/**
 * GameOverState.js
 * -----------------------------------------------------------------------------
 * Game Over 状态。对应设计文档 §7.5 真·Game Over。
 *
 * 两种情况：
 *   1. 失败：PilotHP ≤ 0 且名刀已用尽 → 显示 Game Over，回主菜单，存档清空
 *   2. 胜利：全通关 → 显示胜利画面，回主菜单
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { Button, drawTitle, screenToLogical } from '../utils/UiKit.js?v=20260817_06';

export class GameOverState extends GameState {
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
    this.reason = payload?.reason || 'pilot_hp_depleted';
    this.profile = payload?.profile;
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
      x: 540, y: 500, w: 200, h: 50,
      label: '返回主菜单', color: '#3498db', fontSize: 18,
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
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);

    const isVictory = this.reason === 'victory';

    if (isVictory) {
      drawTitle(ctx, '恭喜通关！', w / 2, 200, { size: 56, color: '#f1c40f', glow: '#f1c40f' });
      drawTitle(ctx, '星骸战纪：位面征途 全篇完结', w / 2, 280, { size: 24, color: '#fff' });
      drawTitle(ctx, '你已征服所有位面，成为真正的星骸织者', w / 2, 320, { size: 16, color: '#aaa' });
    } else {
      drawTitle(ctx, 'GAME OVER', w / 2, 200, { size: 56, color: '#e74c3c', glow: '#e74c3c' });
      drawTitle(ctx, '驾驶员生命耗尽', w / 2, 280, { size: 24, color: '#fff' });
      drawTitle(ctx, '名刀已用尽，无法继续保命', w / 2, 320, { size: 16, color: '#aaa' });
    }

    // 统计信息
    if (this.profile) {
      ctx.fillStyle = '#fff';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`通关位面：${this.profile.planeIndex + (isVictory ? 1 : 0)} / 3`, w / 2, 380);
      ctx.fillText(`通关关卡：${this.profile.totalClearedStages}`, w / 2, 405);
      ctx.fillText(`最终金币：${this.profile.coins}`, w / 2, 430);
    }

    for (const btn of this.buttons) btn.draw(ctx, this.t);
  }
}

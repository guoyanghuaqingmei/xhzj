/**
 * PlaneResultState.js
 * -----------------------------------------------------------------------------
 * 位面结算状态。对应设计文档 §3.3 位面结算时切换坦克。
 *
 * 显示：
 *   1. 当前位面完成信息
 *   2. 玩家可独立更换主战坦克和辅助坦克
 *   3. 切换任意一辆坦克 → 触发重选增益流程
 *   4. 保留原坦克 → 直接进入下一位面
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { Button, drawPanel, drawTitle, screenToLogical } from '../utils/UiKit.js?v=20260817_06';
import { getTanks, getPlanes } from '../core/configLoader.js?v=20260817_06';

export class PlaneResultState extends GameState {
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
    this.completedPlane = payload.plane;
    this.profile = payload.profile;
    this.levelSystem = payload.levelSystem || this.levelSystem;
    this.runState = payload.runState;
    this.run = payload.run || this.run;

    this.newMainId = this.profile.mainTankId;
    this.newSupportId = this.profile.supportTankId;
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
    const tanks = getTanks();
    const planes = getPlanes();
    const nextPlane = planes[this.profile.planeIndex];

    // 标题信息
    // 主战坦克选择（小卡片）
    const mainTanks = tanks.filter(t => t.role === 'damage');
    const supTanks = tanks.filter(t => t.role === 'support');

    const mCardW = 120, mCardH = 60, mGap = 10;
    const mTotal = mainTanks.length * mCardW + (mainTanks.length - 1) * mGap;
    const mStartX = (1280 - mTotal) / 2;
    for (let i = 0; i < mainTanks.length; i++) {
      const tank = mainTanks[i];
      this.buttons.push(new Button({
        x: mStartX + i * (mCardW + mGap), y: 240, w: mCardW, h: mCardH,
        label: tank.name, color: tank.art.color, fontSize: 14,
        onClick: () => { this.newMainId = tank.id; },
      }));
    }

    const sCardW = 120, sCardH = 60, sGap = 10;
    const sTotal = supTanks.length * sCardW + (supTanks.length - 1) * sGap;
    const sStartX = (1280 - sTotal) / 2;
    for (let i = 0; i < supTanks.length; i++) {
      const tank = supTanks[i];
      this.buttons.push(new Button({
        x: sStartX + i * (sCardW + sGap), y: 380, w: sCardW, h: sCardH,
        label: tank.name, color: tank.art.color, fontSize: 14,
        onClick: () => { this.newSupportId = tank.id; },
      }));
    }

    // 继续按钮
    this.buttons.push(new Button({
      x: 440, y: 580, w: 400, h: 60,
      label: '进入下一位面 →', color: '#27ae60', fontSize: 22,
      onClick: () => this._proceed(),
    }));
  }

  _proceed() {
    const result = this.run.switchTanks(this.newMainId, this.newSupportId);
    this.run.saveProgress();

    if (result.tankChanged && result.rerollCount > 0) {
      // 重选增益流程：进入商店 N 次
      this._rerollRemaining = result.rerollCount;
      this._enterRerollShop();
    } else {
      // 直接进入下一位面第一关
      this.run.rerollModifiers();
      const current = this.run.getCurrentStage();
      if (!current) { this.done('main_menu'); return; }
      this.done('battle', {
        stage: current.stage,
        plane: current.plane,
        profile: this.run.profile,
        levelSystem: this.levelSystem,
        runState: this.run.runState,
      });
    }
  }

  _enterRerollShop() {
    // 简化：直接进入商店，商店离店后检查是否还有剩余次数
    const current = this.run.getCurrentStage();
    if (!current) { this.done('main_menu'); return; }
    this.done('buff_shop', {
      stage: current.stage,
      plane: current.plane,
      profile: this.run.profile,
      levelSystem: this.levelSystem,
      runState: this.run.runState,
      run: this.run,
      rerollRemaining: this._rerollRemaining,
    });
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
    // 防抖：进入状态后 500ms 内忽略 mouseup，避免 leaveBtn.onClick() 期间排队的 mouseup 事件触发 _proceed
    if (this.t < 500) return;
    for (const b of this.buttons) {
      b.onMouseUp(x, y);
    }
  }

  render(ctx, w, h) {
    ctx.fillStyle = '#0a0d2a';
    ctx.fillRect(0, 0, w, h);

    drawTitle(ctx, `位面 ${this.completedPlane.id} 完成！`, w / 2, 60, { size: 36, color: '#f1c40f', glow: '#f1c40f' });
    drawTitle(ctx, this.completedPlane.name, w / 2, 110, { size: 22, color: '#aaa' });

    drawTitle(ctx, '选择下一位面的坦克（可保留原坦克）', w / 2, 180, { size: 16, color: '#bbb' });
    drawTitle(ctx, '主战坦克', w / 2, 220, { size: 14, color: '#aaa' });

    for (const btn of this.buttons) {
      if (btn.label === '进入下一位面 →') {
        btn.draw(ctx, this.t);
        continue;
      }
      const isSelected = btn.label === (this.newMainId && this._getTankName(this.newMainId)) ||
                        btn.label === (this.newSupportId && this._getTankName(this.newSupportId));
      // 高亮选中
      const tanks = getTanks();
      const tank = tanks.find(t => t.name === btn.label);
      if (tank) {
        const selected = (tank.role === 'damage' && tank.id === this.newMainId) ||
                        (tank.role === 'support' && tank.id === this.newSupportId);
        btn.color = selected ? '#27ae60' : tank.art.color;
      }
      btn.draw(ctx, this.t);
    }

    // 提示
    const tankChanged = this.newMainId !== this.profile.mainTankId || this.newSupportId !== this.profile.supportTankId;
    ctx.fillStyle = tankChanged ? '#f39c12' : '#27ae60';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    if (tankChanged) {
      ctx.fillText('⚠ 切换坦克将清空旧增益，进入重选流程', w / 2, 540);
    } else {
      ctx.fillText('✓ 保留原坦克，增益保持不变', w / 2, 540);
    }
  }

  _getTankName(id) {
    const tanks = getTanks();
    return tanks.find(t => t.id === id)?.name || '';
  }
}

/**
 * TankSelectState.js
 * -----------------------------------------------------------------------------
 * 坦克选择状态。对应设计文档 §3.2 / §3.3。
 *
 * 玩家选择主战坦克（TC-01/02/03 三选一）和辅助坦克（TC-04/05 二选一）。
 * 选定后开始新局。
 */

import { GameState } from '../core/GameState.js?v=20260817_06';
import { Button, drawPanel, drawTitle, screenToLogical } from '../utils/UiKit.js?v=20260817_06';
import { getTanks } from '../core/configLoader.js?v=20260817_06';
import { RogueRun } from '../core/RogueRun.js?v=20260817_06';
import { drawTankPortrait, drawTankAvatar } from '../utils/TankArt.js?v=20260817_06';

export class TankSelectState extends GameState {
  constructor() {
    super();
    this.buttons = [];
    this._mouseBound = false;
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
    this.selectedMain = null;
    this.selectedSupport = null;
  }

  enter(ctx, done, payload, gameCtx) {
    super.enter(ctx, done, payload, gameCtx);
    this.difficulty = payload?.difficulty || 'normal';
    this.run = payload?.run;
    this.levelSystem = payload?.levelSystem || this.levelSystem;
    if (!this.run) {
      this.run = new RogueRun(this.save, this.levelSystem);
    }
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
    const mainTanks = tanks.filter(t => t.role === 'damage');
    const supportTanks = tanks.filter(t => t.role === 'support');

    // 主战坦克卡片：y=120~460，保证下方留有 260px 给辅助卡 + 按钮
    const mainCardW = 280, mainCardH = 340, mainGap = 20;
    const mainTotalW = mainTanks.length * mainCardW + (mainTanks.length - 1) * mainGap;
    const mainStartX = (1280 - mainTotalW) / 2;
    const mainY = 120;

    for (let i = 0; i < mainTanks.length; i++) {
      const tank = mainTanks[i];
      const x = mainStartX + i * (mainCardW + mainGap);
      const btn = new Button({
        x, y: mainY, w: mainCardW, h: mainCardH,
        label: '', color: tank.art.color, fontSize: 18,
        onClick: () => { this.selectedMain = tank.id; },
      });
      btn.tank = tank;
      btn.slot = 'main';
      this.buttons.push(btn);
    }

    // 辅助坦克卡片：y=490~640，h=150，底部 640 后留有 80px 给按钮
    const supCardW = 280, supCardH = 150, supGap = 20;
    const supTotalW = supportTanks.length * supCardW + (supportTanks.length - 1) * supGap;
    const supStartX = (1280 - supTotalW) / 2;
    const supY = 490;

    for (let i = 0; i < supportTanks.length; i++) {
      const tank = supportTanks[i];
      const x = supStartX + i * (supCardW + supGap);
      const btn = new Button({
        x, y: supY, w: supCardW, h: supCardH,
        label: '', color: tank.art.color, fontSize: 18,
        onClick: () => { this.selectedSupport = tank.id; },
      });
      btn.tank = tank;
      btn.slot = 'support';
      this.buttons.push(btn);
    }

    // 开始游戏按钮：底部居中 (y=660~705，底部 705，画布还剩 15px)
    this.buttons.push(new Button({
      x: 540, y: 660, w: 200, h: 45,
      label: '开始游戏', color: '#27ae60', fontSize: 20,
      onClick: () => this._startGame(),
    }));

    // 返回按钮：左下角（与开始按钮同一水平）
    this.buttons.push(new Button({
      x: 40, y: 660, w: 120, h: 40,
      label: '← 返回', color: '#7f8c8d',
      onClick: () => this.done('difficulty_select', { run: this.run }),
    }));
  }

  _startGame() {
    if (!this.selectedMain || !this.selectedSupport) return;
    this.run.startNewRun(this.difficulty, this.selectedMain, this.selectedSupport);
    this.setRun(this.run);
    // 进入第一场战斗
    const current = this.run.getCurrentStage();
    this.done('battle', {
      stage: current.stage,
      plane: current.plane,
      profile: this.run.profile,
      levelSystem: this.levelSystem,
      runState: this.run.runState,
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
    for (const b of this.buttons) b.onMouseUp(x, y);
  }

  render(ctx, w, h) {
    ctx.fillStyle = '#0a0d2a';
    ctx.fillRect(0, 0, w, h);

    drawTitle(ctx, '选择坦克', w / 2, 30, { size: 32, color: '#87cefa', glow: '#4a6fd9' });
    drawTitle(ctx, '主战坦克（三选一）', w / 2, 90, { size: 18, color: '#aaa' });

    // 主战坦克卡片
    for (const btn of this.buttons) {
      if (btn.slot !== 'main') continue;
      const tank = btn.tank;
      const selected = this.selectedMain === tank.id;

      drawPanel(ctx, btn.x, btn.y, btn.w, btn.h, {
        bg: selected ? 'rgba(40,80,160,0.95)' : 'rgba(20,25,45,0.95)',
        border: selected ? '#fff' : (btn._hover ? tank.art.color : '#3a4a7a'),
      });

      drawTitle(ctx, tank.name, btn.x + btn.w / 2, btn.y + 16, {
        size: 24, color: tank.art.color, glow: tank.art.color, glowSize: 12,
      });
      drawTitle(ctx, tank.tagline, btn.x + btn.w / 2, btn.y + 50, {
        size: 14, color: '#bbb',
      });

      // 坦克矢量图（右上）
      drawTankPortrait(ctx, tank.id,
        btn.x + btn.w - 96, btn.y + 144, 172, { shadow: true });

      // 属性
      ctx.fillStyle = '#fff';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'left';
      const sx = btn.x + 16;
      let sy = btn.y + 90;
      ctx.fillText(`ATK: ${tank.baseStats.atk}`, sx, sy); sy += 20;
      ctx.fillText(`SPD: ${tank.baseStats.spd}`, sx, sy); sy += 20;
      ctx.fillText(`暴击: ${(tank.baseStats.critRate * 100).toFixed(0)}%`, sx, sy); sy += 20;
      ctx.fillText(`暴伤: ${(tank.baseStats.critDmg * 100).toFixed(0)}%`, sx, sy); sy += 20;
      if (tank.baseStats.breakPower > 0) { ctx.fillText(`削韧: ${tank.baseStats.breakPower}`, sx, sy); sy += 20; }
      if (tank.baseStats.dotPower > 0) { ctx.fillText(`DoT 威力: ${tank.baseStats.dotPower}`, sx, sy); sy += 20; }

      // 技能
      ctx.fillStyle = tank.art.color;
      ctx.font = 'bold 12px sans-serif';
      sy = btn.y + 220;
      ctx.fillText(`普攻：${tank.basic.name}`, sx, sy); sy += 18;
      ctx.fillStyle = '#ddd';
      ctx.font = '11px sans-serif';
      this._wrapText(ctx, tank.basic.desc, sx, sy, btn.w - 32, 14); sy += 28;

      ctx.fillStyle = tank.art.color;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`战技：${tank.skill.name}`, sx, sy); sy += 18;
      ctx.fillStyle = '#ddd';
      ctx.font = '11px sans-serif';
      this._wrapText(ctx, tank.skill.desc, sx, sy, btn.w - 32, 14); sy += 28;

      ctx.fillStyle = tank.art.color;
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(`终结技：${tank.ultimate.name}`, sx, sy); sy += 18;
      ctx.fillStyle = '#ddd';
      ctx.font = '11px sans-serif';
      this._wrapText(ctx, tank.ultimate.desc, sx, sy, btn.w - 32, 14);

      if (selected) {
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('✓ 已选择', btn.x + btn.w / 2, btn.y + btn.h - 16);
      }
    }

    // 辅助坦克
    drawTitle(ctx, '辅助坦克（二选一）', w / 2, 460, { size: 18, color: '#aaa' });
    for (const btn of this.buttons) {
      if (btn.slot !== 'support') continue;
      const tank = btn.tank;
      const selected = this.selectedSupport === tank.id;

      drawPanel(ctx, btn.x, btn.y, btn.w, btn.h, {
        bg: selected ? 'rgba(40,80,160,0.95)' : 'rgba(20,25,45,0.95)',
        border: selected ? '#fff' : (btn._hover ? tank.art.color : '#3a4a7a'),
      });

      drawTitle(ctx, tank.name, btn.x + btn.w / 2, btn.y + 10, {
        size: 20, color: tank.art.color, glow: tank.art.color, glowSize: 10,
      });
      drawTitle(ctx, tank.tagline, btn.x + btn.w / 2, btn.y + 36, {
        size: 12, color: '#bbb',
      });

      // 坦克矢量图（右侧小尺寸）
      drawTankPortrait(ctx, tank.id,
        btn.x + btn.w - 56, btn.y + 94, 112, { shadow: true });

      ctx.fillStyle = '#fff';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'left';
      let sy = btn.y + 58;
      ctx.fillStyle = tank.art.color;
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText(`战技：${tank.skill.name}`, btn.x + 16, sy); sy += 13;
      ctx.fillStyle = '#ddd';
      ctx.font = '11px sans-serif';
      this._wrapText(ctx, tank.skill.desc, btn.x + 16, sy, btn.w - 128, 12); sy += 28;
      ctx.fillStyle = tank.art.color;
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText(`终结技：${tank.ultimate.name}`, btn.x + 16, sy); sy += 13;
      ctx.fillStyle = '#ddd';
      ctx.font = '11px sans-serif';
      this._wrapText(ctx, tank.ultimate.desc, btn.x + 16, sy, btn.w - 128, 12);

      if (selected) {
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('✓ 已选择', btn.x + btn.w / 2, btn.y + btn.h - 10);
      }
    }

    // 其他按钮
    for (const btn of this.buttons) {
      if (btn.slot) continue;
      if (btn.label === '开始游戏') {
        btn.disabled = !this.selectedMain || !this.selectedSupport;
      }
      btn.draw(ctx, this.t);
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

/**
 * BattleRenderer.js
 * -----------------------------------------------------------------------------
 * 战斗画面渲染器。对应设计文档 §8.4 战斗界面。
 *
 * 布局（1280×720）：
 *   顶部 HUD：行动数倒计时 / AUTO 按钮 / 速度按钮 / 金币 / PilotHP
 *   中部：敌人区（上方）+ 玩家坦克区（下方）
 *   右侧：行动序列条（AV 队列预览）
 *   左下：SP 球 / 双坦能量条 / 技能按钮
 *
 * 渲染层次：
 *   1. 背景（按位面主题）
 *   2. 敌人（血条/韧性条/意图图标）
 *   3. 玩家坦克（共用 HP 条/护盾条/能量条/SP 球）
 *   4. 行动序列条
 *   5. 顶部 HUD
 *   6. 飘字/特效
 *   7. 模态层（胜利/失败/超时/Boss 管切换）
 */

import { hexToRgba, lightenColor, easeOutCubic, clamp } from '../utils/utils.js?v=20260817_06';
import { drawTankAvatar, drawTankPortrait, getTankPalette, drawEnemyAvatar, getEnemyPalette } from '../utils/TankArt.js?v=20260817_06';

const PLANE_THEMES = {
  1: { bgTop: '#1a2540', bgBot: '#0a1228', accent: '#e67e22', name: '晨星之野' },
  2: { bgTop: '#2a1a40', bgBot: '#150828', accent: '#8e44ad', name: '暮霭之渊' },
  3: { bgTop: '#1a0a28', bgBot: '#080010', accent: '#2c3e50', name: '终焉之座' },
};

export class BattleRenderer {
  constructor() {
    this.t = 0;
  }

  render(ctx, w, h, battle) {
    this.t += 16;
    const theme = PLANE_THEMES[battle.plane?.id] || PLANE_THEMES[1];

    // 1. 背景
    this._drawBackground(ctx, w, h, theme, battle);

    // 2. 敌人
    this._drawEnemies(ctx, w, h, battle);

    // 3. 玩家坦克
    this._drawPlayerArea(ctx, w, h, battle);

    // 3.5 技能按钮（等待输入时显示）
    this._drawSkillButtons(ctx, w, h, battle);

    // 3.6 攻击特效（在HUD之下，玩家/敌人之上）
    this._drawAttackEffects(ctx, w, h, battle);

    // 3.7 全局效果（击破闪光、屏幕震动等）
    this._drawGlobalEffects(ctx, w, h, battle);

    // 4. 行动序列条
    this._drawActionQueue(ctx, w, h, battle);

    // 5. 顶部 HUD
    this._drawTopHud(ctx, w, h, battle);

    // 6. 飘字/特效
    this._drawFloatingTexts(ctx, w, h, battle);

    // 7. 模态层
    this._drawModal(ctx, w, h, battle);
  }

  _drawBackground(ctx, w, h, theme, battle) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, theme.bgTop);
    grad.addColorStop(1, theme.bgBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 星点装饰
    ctx.save();
    for (let i = 0; i < 50; i++) {
      const x = (i * 137) % w;
      const y = (i * 71 + this.t * 0.02) % h;
      const a = 0.2 + 0.3 * Math.sin(this.t * 0.001 + i);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.restore();
  }

  _drawEnemies(ctx, w, h, battle) {
    battle.enemyRects = [];
    battle.tankRects = battle.tankRects || {};
    const enemies = battle.enemies.filter(e => e.alive);
    const total = enemies.length || 1;
    const slotW = w / (total + 1);
    const selectingTarget = !!battle.selectedSkill;

    enemies.forEach((enemy, i) => {
      const cx = slotW * (i + 1);
      const cy = 210;  // 敌人中心上移，和坦克拉开距离
      // 按类型决定基础半径：BOSS 更大
      const enemyType = enemy.type || (enemy.isBoss ? 'boss' : 'normal');
      const isBoss = enemyType === 'boss';
      const isElite = enemyType === 'elite';
      const r = isBoss ? 70 : (isElite ? 58 : 52);

      // 存储点击区域和绘制坐标（供攻击特效使用）
      const rect = { x: cx - r, y: cy - r, w: r * 2, h: r * 2, enemyId: enemy.uid };
      battle.enemyRects.push(rect);
      battle.enemyRects[enemy.uid] = { cx, cy, r, ...rect };  // 以uid为key也存一份

      // 目标选择高亮（圆外一圈 + BOSS 八角适配）
      if (selectingTarget) {
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 0.006);
        ctx.save();
        ctx.strokeStyle = `rgba(241,196,15,${0.4 + pulse * 0.6})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 12 + pulse * 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // —— 上方：名字（颜色匹配主色） + 蓄力意图 + BOSS 标签 ——
      const nameY = cy - r - (isBoss ? 68 : 56);
      const nameColor = enemy.art?.color || (isBoss ? '#ff3050' : (isElite ? '#9b79ff' : '#ff7f2a'));
      ctx.save();
      // BOSS：左侧金字标签
      if (isBoss) {
        ctx.fillStyle = '#ffc83d';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('◈ BOSS', cx - 4, nameY);
      } else if (isElite) {
        ctx.fillStyle = '#b388ff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('◆ 精英', cx - 4, nameY + 1);
      }
      // 名字（匹配主色，加白描边让字清晰）
      ctx.font = isBoss ? 'bold 17px sans-serif' : 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      // 文字描边
      ctx.lineWidth = isBoss ? 4 : 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(enemy.name, cx, nameY);
      ctx.fillStyle = nameColor;
      ctx.fillText(enemy.name, cx, nameY);

      // 蓄力意图（名字下方）
      if (enemy.chargePending) {
        ctx.fillStyle = '#ff6b6b';
        ctx.font = 'bold 12px sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.strokeText('⚠ 蓄力中', cx, nameY + (isBoss ? 22 : 18));
        ctx.fillText('⚠ 蓄力中', cx, nameY + (isBoss ? 22 : 18));
      }

      // 血条（圆正上方）：BOSS 更宽
      const barW = isBoss ? 200 : 150;
      const barX = cx - barW / 2;
      const barY = cy - r - (isBoss ? 38 : 32);
      const hpR = clamp(enemy.hp / enemy.maxHp, 0, 1);
      this._drawBar(ctx, barX, barY, barW, isBoss ? 10 : 8, hpR, '#e74c3c', '#3a1010');

      // Boss 多管血分段指示（仅 boss 关 + bossPhaseCount > 1）
      if (isBoss && battle.bossPhaseCount && battle.bossPhaseCount > 1) {
        const totalPhases = battle.bossPhaseCount;
        const currentPhase = (battle.bossPhaseIndex || 0) + 1;
        const segW = barW / totalPhases;
        const barH = 10;
        // 1) 已击破的段（左侧 currentPhase-1 段）金色半透明覆盖
        if (currentPhase > 1) {
          ctx.fillStyle = 'rgba(241,196,15,0.35)';
          ctx.fillRect(barX, barY, segW * (currentPhase - 1), barH);
        }
        // 2) 段分割竖线
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 1.5;
        for (let k = 1; k < totalPhases; k++) {
          const x = barX + k * segW;
          ctx.beginPath();
          ctx.moveTo(x, barY);
          ctx.lineTo(x, barY + barH);
          ctx.stroke();
        }
        // 3) 当前阶段标识（血条左上方）
        ctx.fillStyle = '#f1c40f';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`Boss 阶段 ${currentPhase}/${totalPhases}`, barX, barY - 4);
      }

      // HP 数字
      ctx.fillStyle = '#fff';
      ctx.font = isBoss ? '11px sans-serif' : '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${Math.max(0, Math.floor(enemy.hp))}/${enemy.maxHp}`, cx, barY - 4);

      // 破防（韧性）条：紧贴血条下方
      if (enemy.maxToughness > 0) {
        const toughRatio = enemy.toughness / enemy.maxToughness;
        this._drawBar(ctx, barX, barY + (isBoss ? 14 : 12), barW, isBoss ? 5 : 4, toughRatio, '#f39c12', '#3a2010');
        if (enemy.isBroken) {
          ctx.fillStyle = '#00ffff';
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText('BREAK!', cx, barY + (isBoss ? 32 : 28));
        }
      }
      ctx.restore();

      // —— 敌人主体：矢量坦克头像（替换原来的圆形+首字）——
      const artEnemyId = enemy.art?.enemyId || enemy.art?.paletteId ||
        (isBoss ? 'enemy_red' : (isElite ? 'enemy_purple' : 'enemy_gray'));
      ctx.save();
      drawEnemyAvatar(ctx, artEnemyId, cx, cy, r, {
        type: enemyType,
      });
      ctx.restore();

      // === DOT 层数：毒素圈 + 层数字（配色匹配苔寐 TC-03 薄荷绿+金） ===
      const dotTotal = (enemy.dotStacks || []).reduce((s, x) => s + (x.count || 0), 0);
      if (dotTotal > 0) {
        ctx.save();
        const dotPal = getTankPalette('TC-03'); // DOT 唯一来源是 TC-03
        // 毒素旋转圈（3圈粒子绕敌人，绿+金相间）
        const ringCount = Math.min(3, Math.ceil(dotTotal / 10));
        for (let k = 0; k < ringCount; k++) {
          const ringR = r + 10 + k * 8;
          const baseA = this.t * 0.003 * (k % 2 === 0 ? 1 : -1);
          ctx.globalAlpha = 0.75;
          for (let j = 0; j < 8; j++) {
            const ang = baseA + (j / 8) * Math.PI * 2;
            const px = cx + Math.cos(ang) * ringR;
            const py = cy + Math.sin(ang) * ringR;
            const pr = 2 + (k === 0 ? 1.5 : 0);
            ctx.fillStyle = (j % 2 === 0) ? hexToRgba(dotPal.bodyDark, 0.92) : hexToRgba(dotPal.pattern, 0.92);
            ctx.beginPath();
            ctx.arc(px, py, pr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;

        // DOT 层数徽章（放在敌人圆右下，使用薄荷绿+金）
        const badgeX = cx + r - (isBoss ? 2 : 4);
        const badgeY = cy + r - (isBoss ? 2 : 4);
        const br = isBoss ? 17 : 14;
        ctx.fillStyle = dotPal.bodyDark;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = dotPal.pattern;
        ctx.lineWidth = isBoss ? 2.2 : 1.8;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = isBoss ? 'bold 14px sans-serif' : 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${dotTotal}`, badgeX, badgeY + 1);
        ctx.restore();
      }
    });
  }

  _drawPlayerArea(ctx, w, h, battle) {
    // 横排双坦卡片：左主坦、右辅坦，卡片宽度 280，高度 180，两者中间留 60 间隔
    // 坦克位置从 510 → 550（下移，和敌人拉开距离）
    const cardW = 280, cardH = 180, gap = 60;
    const startX = (w - (cardW * 2 + gap)) / 2;
    const cardY = 550;

    // 保存坦克中心坐标（攻击特效起点）
    battle.tankRects = battle.tankRects || {};
    battle.tankRects.main = { cx: startX + 68, cy: cardY + cardH / 2, cardX: startX, cardY };
    battle.tankRects.support = { cx: startX + cardW + gap + 68, cy: cardY + cardH / 2, cardX: startX + cardW + gap, cardY };

    this._drawTankPortrait(ctx, startX,              cardY, cardW, cardH, battle.mainTank,    '主战', battle);
    this._drawTankPortrait(ctx, startX + cardW + gap, cardY, cardW, cardH, battle.supportTank, '辅助', battle);

    // 左下：驾驶员信息条（原战技点位改为 驾驶员血量 + 金币 + 剩余行动）
    this._drawPilotInfo(ctx, 20, cardY + 30, battle);
  }

  _drawTankPortrait(ctx, cx, cy, cardW, cardH, tank, label, battle) {
    if (!tank) return;
    const color = tank.art?.color || '#888';
    // 血条改为按各坦克独立 hp/maxHp 计算
    const tankMaxHp = tank.maxHp || battle.maxBattleHp || 1;
    const tankHp = (tank.hp != null) ? tank.hp : battle.battleHp;
    const hpRatio = Math.max(0, tankHp) / Math.max(1, tankMaxHp);
    // 护盾比例按当前坦克 maxHp 估算，避免辅坦护盾条占满整个血条
    const shieldRatio = Math.min(1, (battle.shield || 0) / Math.max(1, tankMaxHp));
    const energyRatio = tank.energy / tank.energyMax;

    ctx.save();
    // 卡片背景
    ctx.fillStyle = 'rgba(15,20,40,0.75)';
    ctx.fillRect(cx, cy, cardW, cardH);
    ctx.strokeStyle = hexToRgba(color, 0.6);
    ctx.lineWidth = 2;
    ctx.strokeRect(cx + 0.5, cy + 0.5, cardW - 1, cardH - 1);

    // 左侧：圆形头像（坦克矢量图）
    const headR = 48;
    const headCx = cx + headR + 20;  // 左 padding 20
    const headCy = cy + cardH / 2;
    drawTankAvatar(ctx, tank.id, headCx, headCy, headR);

    // 右侧信息区起点
    const infoX = headCx + headR + 16;
    const infoW = cardW - (infoX - cx) - 12;

    // 名称 + 主/辅标签
    ctx.fillStyle = color;
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(tank.name, infoX, cy + 20);

    ctx.fillStyle = hexToRgba(color, 0.85);
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(label, infoX, cy + 42);

    // HP + 护盾组合条（按当前坦克独立 hp/maxHp 计算）
    const barY = cy + 70, barH = 10;
    // 整个底色
    ctx.fillStyle = '#0a2010';
    ctx.fillRect(infoX, barY, infoW, barH);
    // 护盾仅显示在被打的那一边会复杂，简化：双方共享护盾池，血条末端附加显示
    if (battle.shield > 0) {
      const hpW = infoW * clamp(hpRatio, 0, 1);
      const shieldAddW = infoW * clamp(shieldRatio, 0, 1);
      ctx.fillStyle = '#3498db';
      ctx.fillRect(infoX + Math.min(hpW, infoW - shieldAddW), barY, shieldAddW, barH);
      ctx.fillStyle = '#27ae60';
      ctx.fillRect(infoX, barY, hpW, barH);
    } else {
      ctx.fillStyle = '#27ae60';
      ctx.fillRect(infoX, barY, infoW * clamp(hpRatio, 0, 1), barH);
    }
    // 死亡时画红色斜线表示已阵亡
    if (tank.alive === false) {
      ctx.strokeStyle = 'rgba(231,76,60,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(infoX, barY);
      ctx.lineTo(infoX + infoW, barY + barH);
      ctx.moveTo(infoX + infoW, barY);
      ctx.lineTo(infoX, barY + barH);
      ctx.stroke();
    }
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.strokeRect(infoX + 0.5, barY + 0.5, infoW - 1, barH - 1);

    // HP 数字：显示该坦克自己的 hp/maxHp，全局护盾池单独标注
    ctx.fillStyle = '#fff';
    ctx.font = '11px sans-serif';
    const hpText = `${Math.max(0, Math.floor(tankHp))}/${Math.floor(tankMaxHp)}`;
    const shieldText = battle.shield > 0 ? ` +${Math.floor(battle.shield)}盾` : '';
    ctx.fillText(hpText + shieldText, infoX, barY + barH + 4);

    // 能量条
    const ey = barY + barH + 22;
    this._drawBar(ctx, infoX, ey, infoW, 6, energyRatio, '#f1c40f', '#2a2010');
    ctx.fillStyle = '#fff';
    ctx.font = '10px sans-serif';
    ctx.fillText(`能量 ${Math.floor(tank.energy)}/${tank.energyMax}`, infoX, ey + 10);

    // Buff 图标占位（卡片底部）
    const buffY = cardH - 22;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(cx + 20 + i * 18, cy + buffY, 14, 14);
    }
    ctx.fillStyle = '#888';
    ctx.font = '10px sans-serif';
    ctx.fillText('状态/Buff', cx + 20 + 5 * 18 + 6, cy + buffY + 10);
    ctx.restore();
  }

  /**
   * 波次标签（仅多波关卡显示）。
   * 在指定位置画一个"当前波次 X/Y"的薄荷绿小标签，水平居中于 [x, x+w]。
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} x - 容器左上 x
   * @param {number} y - 标签顶部 y
   * @param {number} w - 容器宽度（用于水平居中）
   * @param {Object} battle - 战斗状态（取 waves / currentWaveIndex）
   */
  _drawWaveBadge(ctx, x, y, w, battle) {
    const waves = battle?.waves || [];
    const total = waves.length;
    if (total <= 1) return;
    const cur = Math.min(total, Math.max(1, (battle.currentWaveIndex || 0) + 1));
    const text = `当前波次 ${cur}/${total}`;
    ctx.save();
    ctx.font = 'bold 12px sans-serif';
    const tw = ctx.measureText(text).width;
    const padX = 10, badgeH = 18;
    const bx = x + (w - (tw + padX * 2)) / 2;
    const by = y;
    // 薄荷绿底
    ctx.fillStyle = 'rgba(176,255,122,0.18)';
    this._roundRect(ctx, bx, by, tw + padX * 2, badgeH, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(176,255,122,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, tw + padX * 2 - 1, badgeH - 1);
    ctx.fillStyle = '#b0ff7a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + (tw + padX * 2) / 2, by + badgeH / 2);
    ctx.restore();
  }

  /**
   * 左下：驾驶员信息条（血量 + 金币），参考星穹铁道左下人物状态
   * 行动数已取消：不再显示行动数倒计时
   */
  _drawPilotInfo(ctx, x, y, battle) {
    const panelW = 270, panelH = 100;
    ctx.save();

    // 波次标签（仅多波关卡）：显示在驾驶员面板上方一段距离
    this._drawWaveBadge(ctx, x, y - 26, panelW, battle);

    // 面板背景
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    this._roundRect(ctx, x, y, panelW, panelH, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 标题：驾驶员
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('驾驶员', x + 16, y + 12);

    // HP 条
    const hpRatio = clamp((battle.profile?.pilotHp || 0) / (battle.profile?.pilotHpMax || 100), 0, 1);
    this._drawBar(ctx, x + 16, y + 36, panelW - 32, 12, hpRatio, '#e74c3c', '#3a1010');
    // HP 数字
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`生命 ${battle.profile?.pilotHp || 0}/${battle.profile?.pilotHpMax || 100}`, x + 16, y + 52);

    // 金币
    ctx.fillStyle = '#f1c40f';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`💰 金币 ${battle.profile?.coins || 0}`, x + 16, y + 72);

    // 行动数已取消，不再显示
    ctx.restore();
  }

  /**
   * 战技点（四角菱形 + 文字）：参考星穹铁道，放在普攻大圆左侧同一水平线
   * SP 文案改为「战技点 x/5」；文字标签放在菱形上方，避免与普攻按钮重叠
   */
  _drawSkillPoints(ctx, x, y, sp) {
    const size = 16;  // 菱形外接圆半径（略小，贴近普攻圆）
    const gap = 6;

    // 5 个菱形横向排列的总宽度
    const totalW = 5 * (size * 2) + 4 * gap;
    const centerX = x + totalW / 2;

    // 上方文字 "战技点 x/5"（居中）
    ctx.save();
    ctx.fillStyle = '#f1c40f';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`战技点 ${sp}/5`, centerX, y - size - 6);
    ctx.fillStyle = '#aaa';
    ctx.font = '10px sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('普攻+1 · 战技-1', centerX, y + size + 6);
    ctx.restore();

    // 5 个菱形（横向排列）
    for (let i = 0; i < 5; i++) {
      const cx = x + size + i * (size * 2 + gap);
      const cy = y;
      const filled = i < sp;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, cy - size);      // 上顶点
      ctx.lineTo(cx + size, cy);      // 右顶点
      ctx.lineTo(cx, cy + size);      // 下顶点
      ctx.lineTo(cx - size, cy);      // 左顶点
      ctx.closePath();
      ctx.fillStyle = filled ? '#f1c40f' : 'rgba(60, 50, 20, 0.55)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = filled ? '#fff' : 'rgba(150,130,80,0.5)';
      ctx.stroke();
      // 中心高光（小菱形）
      if (filled) {
        ctx.beginPath();
        const s2 = size * 0.4;
        ctx.moveTo(cx, cy - s2);
        ctx.lineTo(cx + s2, cy);
        ctx.lineTo(cx, cy + s2);
        ctx.lineTo(cx - s2, cy);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,255,255,0.4)';
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /**
   * 技能按钮：普攻 / 战技 / 终结技
   * 仅在 WAITING_INPUT 阶段且当前行动者是玩家坦克时显示。
   * 按钮位置存入 battle.skillBtnRects 供 BattleState 点击检测。
   */
  _drawSkillButtons(ctx, w, h, battle) {
    // === 战技点（始终显示）：移至普攻大圆左侧同一水平线（参考星穹铁道）===
    // 普攻大圆位置：w-100, h-90, r=64；战技点放在其左侧，y 与普攻对齐
    // 5 个菱形总宽 184px，与普攻圆左边界留 16px 间隔
    this._drawSkillPoints(ctx, w - 364, h - 90, battle.sp);

    battle.skillBtnRects = [];
    if (!battle.phase || battle.phase !== 'waiting_input') return;
    if (!battle.currentActor) return;
    const isMain = battle.currentActor.type === 'main';
    const isSupport = battle.currentActor.type === 'support';
    if (!isMain && !isSupport) return;

    const tank = isMain ? battle.mainTank : battle.supportTank;
    if (!tank) return;

    // 品字形三圆心（右下区域）
    const basic = { cx: w - 100, cy: h - 90,  r: 64 };  // 底部大圆：普攻
    const ult   = { cx: w - 200, cy: h - 200, r: 46 };  // 左上小圆：终结技
    const skill = { cx: w -  90, cy: h - 210, r: 46 };  // 右上小圆：战技

    const buttons = [
      { type: 'basic',    label: '普攻',    skill: tank.basic,    color: '#3498db', cost: '战技点+1', ...basic, big: true  },
      { type: 'skill',    label: '战技',    skill: tank.skill,    color: '#e67e22', cost: '战技点-1', ...skill, big: false },
      { type: 'ultimate', label: '终结技', skill: tank.ultimate, color: '#9b59b6', cost: `${tank.energyMax}能量`, ...ult, big: false },
    ];

    for (const b of buttons) {
      // 命中框（包围矩形，与圆心/半径一致，点击可覆盖整个圆）
      const rect = {
        x: b.cx - b.r, y: b.cy - b.r, w: b.r * 2, h: b.r * 2,
        type: b.type, tankSlot: isMain ? 'main' : 'support'
      };
      battle.skillBtnRects.push(rect);

      const selected = battle.selectedSkill === b.type;
      const canUse = this._canUseSkill(battle, tank, b.type);

      ctx.save();
      // 圆外环：选中/终结技就绪脉冲
      if (selected || (b.type === 'ultimate' && tank.energy >= tank.energyMax)) {
        const pulse = 0.5 + 0.5 * Math.sin(this.t * 0.005);
        ctx.strokeStyle = selected
          ? `rgba(241,196,15,${0.4 + pulse * 0.6})`
          : `rgba(241,196,15,${0.2 + pulse * 0.3})`;
        ctx.lineWidth = 3 + pulse * 3;
        ctx.beginPath();
        ctx.arc(b.cx, b.cy, b.r + 6 + pulse * 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 主圆（底色）
      ctx.beginPath();
      ctx.arc(b.cx, b.cy, b.r, 0, Math.PI * 2);
      ctx.fillStyle = canUse
        ? (selected ? hexToRgba(b.color, 0.85) : hexToRgba(b.color, 0.35))
        : 'rgba(30,30,40,0.6)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = canUse ? b.color : '#444';
      ctx.stroke();

      // 内圈装饰环
      ctx.beginPath();
      ctx.arc(b.cx, b.cy, b.r * 0.72, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba('#fff', canUse ? 0.25 : 0.08);
      ctx.lineWidth = 1;
      ctx.stroke();

      // 图标（根据技能类型用简笔 SVG 式形状近似）
      ctx.strokeStyle = canUse ? '#fff' : '#666';
      ctx.lineWidth = b.big ? 4 : 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (b.type === 'basic') {
        // 普攻：一支斜向右下的短矛
        ctx.beginPath();
        ctx.moveTo(b.cx - b.r * 0.5, b.cy - b.r * 0.5);
        ctx.lineTo(b.cx + b.r * 0.35, b.cy + b.r * 0.35);
        ctx.stroke();
        // 矛尖
        ctx.fillStyle = canUse ? '#fff' : '#666';
        ctx.beginPath();
        ctx.moveTo(b.cx + b.r * 0.5, b.cy + b.r * 0.2);
        ctx.lineTo(b.cx + b.r * 0.35, b.cy + b.r * 0.35);
        ctx.lineTo(b.cx + b.r * 0.2, b.cy + b.r * 0.2);
        ctx.closePath();
        ctx.fill();
      } else if (b.type === 'skill') {
        // 战技：菱形（替换原 X 形斩击）
        const dr = b.r * 0.5;
        ctx.beginPath();
        ctx.moveTo(b.cx, b.cy - dr);       // 上顶点
        ctx.lineTo(b.cx + dr, b.cy);      // 右顶点
        ctx.lineTo(b.cx, b.cy + dr);      // 下顶点
        ctx.lineTo(b.cx - dr, b.cy);      // 左顶点
        ctx.closePath();
        ctx.fillStyle = canUse ? 'rgba(255,255,255,0.25)' : 'rgba(80,80,80,0.25)';
        ctx.fill();
        ctx.stroke();
      } else {
        // 终结技：从中心射出的 5 角"爆炸星"
        ctx.fillStyle = canUse ? '#fff' : '#666';
        ctx.beginPath();
        const spikes = 5, outerR = b.r * 0.5, innerR = b.r * 0.2;
        for (let i = 0; i < spikes * 2; i++) {
          const ang = (i * Math.PI) / spikes - Math.PI / 2;
          const rr = i % 2 === 0 ? outerR : innerR;
          const px = b.cx + Math.cos(ang) * rr;
          const py = b.cy + Math.sin(ang) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }

      // 按钮底部文字：标签 + 消耗
      ctx.textAlign = 'center';
      ctx.fillStyle = canUse ? '#fff' : '#555';
      ctx.font = b.big ? 'bold 13px sans-serif' : 'bold 11px sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(b.label, b.cx, b.cy + b.r + 4);
      ctx.font = b.big ? '10px sans-serif' : '10px sans-serif';
      ctx.fillStyle = canUse ? '#ccc' : '#444';
      ctx.fillText(b.cost, b.cx, b.cy + b.r + 20);
      ctx.restore();
    }

    // 提示文字（提示区：放在按钮区域上方一点）
    if (battle.selectedSkill) {
      ctx.save();
      ctx.fillStyle = '#f1c40f';
      ctx.font = 'bold 15px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('选择目标 →', w - 40, h - 290);
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = '#aaa';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      const slotLabel = isMain ? '主战' : '辅助';
      ctx.fillText(`${slotLabel} · ${tank.name || ''} 的回合`, w - 40, h - 290);
      ctx.restore();
    }
  }

  _canUseSkill(battle, tank, skillType) {
    if (skillType === 'basic') return true;
    if (skillType === 'skill') return battle.sp >= 1;
    if (skillType === 'ultimate') return tank.energy >= tank.energyMax;
    return false;
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  _drawActionQueue(ctx, w, h, battle) {
    if (!battle) return;

    // === 收集数据 ===
    // AV 行动值系统驱动：_peekFixedTurnOrder 内部调用 av.peekQueue
    const queue = (typeof battle._peekFixedTurnOrder === 'function')
      ? battle._peekFixedTurnOrder(6)
      : (battle.av ? battle.av.peekQueue(6) : []);

    // === 单个合并面板布局 ===
    const panelX = 20;
    let panelY = 120;
    const panelW = 270;
    // 上半：固定 3 行（主/辅/敌组）展示下次出手距
    const rowH = 50;
    const actionListH = 3 * rowH + 48;
    const predictH = 88;
    const gap = 0;
    const panelH = actionListH + gap + predictH;

    ctx.save();
    // 单一大面板
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    this._roundRect(ctx, panelX, panelY, panelW, panelH, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // ===== 上：行动顺序（AV 驱动） =====
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('行动顺序', panelX + 16, panelY + 14);
    ctx.fillStyle = '#7f8c8d';
    ctx.font = '10px sans-serif';
    ctx.fillText('AV 行动值驱动', panelX + 84, panelY + 16);

    // 当前行动者高亮：基于 currentActor.type（AV 系统驱动）
    const currentType = battle.currentActor?.type;
    const curTurn = currentType === 'main' ? 0 : currentType === 'support' ? 1 : currentType === 'enemy' ? 2 : -1;
    // 三行：主坦 / 辅坦 / 敌方组
    const rows = [
      { type: 'main',    name: battle.mainTank?.name || '主战',   color: battle.mainTank?.art?.color || '#e74c3c', alive: !!(battle.mainTank && battle.mainTank.alive), slot: 0 },
      { type: 'support', name: battle.supportTank?.name || '辅助', color: battle.supportTank?.art?.color || '#f1c40f', alive: !!(battle.supportTank && battle.supportTank.alive), slot: 1 },
      { type: 'enemy',   name: '敌方组',                         color: '#95a5a6',                                          alive: battle.enemies.some(e => e.alive), slot: 2 },
    ];

    for (let i = 0; i < rows.length; i++) {
      const u = rows[i];
      const rowY = panelY + 40 + i * rowH;
      const headX = panelX + 28;
      const headY = rowY + 18;
      const isCurrent = i === curTurn && u.alive;
      const isWaiting = !u.alive;

      // 头像：坦克用矢量图，敌人用单色彩圆
      if (u.type === 'main' && battle.mainTank) {
        drawTankAvatar(ctx, battle.mainTank.id, headX, headY, 15);
      } else if (u.type === 'support' && battle.supportTank) {
        drawTankAvatar(ctx, battle.supportTank.id, headX, headY, 15);
      } else {
        ctx.fillStyle = isWaiting ? '#444' : u.color;
        ctx.beginPath();
        ctx.arc(headX, headY, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.lineWidth = 1;
        ctx.stroke();
        const shortLabel = u.type === 'main' ? '主' : u.type === 'support' ? '辅' : '敌';
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortLabel, headX, headY + 1);
      }

      // 名字（用图片主色）
      ctx.fillStyle = isWaiting ? '#666' : u.color;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(u.name, headX + 24, rowY + 4);

      // 右侧标签：当前/等待/已倒下
      const barX = headX + 24;
      const barW = panelW - (barX - panelX) - 16;
      ctx.fillStyle = isCurrent ? '#f1c40f' : (isWaiting ? '#666' : '#bdc3c7');
      ctx.font = isCurrent ? 'bold 10px sans-serif' : '10px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(isCurrent ? '▶ 行动中' : (isWaiting ? '已倒下' : '待命'), barX + barW, rowY + 4);

      // 进度条：当前 100%、下次 66%、再下次 33%
      const barY = rowY + 22;
      let progress = 0;
      if (isCurrent) progress = 1;
      else {
        const stepDist = (u.slot - curTurn + 3) % 3;
        progress = stepDist === 0 ? 1 : (stepDist === 1 ? 0.66 : 0.33);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(barX, barY, barW, 10);
      ctx.fillStyle = isWaiting ? '#444' : u.color;
      ctx.fillRect(barX, barY, barW * progress, 10);
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1;
      ctx.strokeRect(barX + 0.5, barY + 0.5, barW - 1, 9);
    }

    // ===== 分隔线 =====
    const sepY = panelY + actionListH - 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(panelX + 14, sepY);
    ctx.lineTo(panelX + panelW - 14, sepY);
    ctx.stroke();

    // ===== 下：行动序列·预测（基于固定轮转） =====
    const queueAreaTop = panelY + actionListH + gap;
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('行动序列 · 预测', panelX + 16, queueAreaTop + 14);

    const dotY = queueAreaTop + 44;
    const dotR = 14;
    const dotGap = 8;
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i];
      const isCurrent = i === 0;
      const tankArt = (u.type === 'main' && battle.mainTank) ? battle.mainTank.art :
                       (u.type === 'support' && battle.supportTank) ? battle.supportTank.art : null;
      const color = tankArt ? (tankArt.color) :
                    (u.type === 'main' ? '#e74c3c' : u.type === 'support' ? '#f1c40f' : '#95a5a6');
      const dx = panelX + 20 + dotR + i * (dotR * 2 + dotGap);

      if (tankArt && (u.type === 'main' || u.type === 'support')) {
        const tankId = u.type === 'main' ? battle.mainTank.id : battle.supportTank.id;
        ctx.save();
        ctx.globalAlpha = isCurrent ? 1 : 0.55;
        drawTankAvatar(ctx, tankId, dx, dotY, dotR);
        ctx.restore();
      } else {
        ctx.fillStyle = isCurrent ? color : hexToRgba(color, 0.5);
        ctx.beginPath();
        ctx.arc(dx, dotY, dotR, 0, Math.PI * 2);
        ctx.fill();
        const label = u.type === 'main' ? '主' : u.type === 'support' ? '辅' : '敌';
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, dx, dotY + 1);
      }

      if (isCurrent) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(dx, dotY, dotR + 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (i > 0) {
        ctx.fillStyle = '#7f8c8d';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(`${i + 1}`, dx, dotY + dotR + 2);
      }
    }
    ctx.restore();

    // 波次标签（仅多波关卡）：显示在行动序列面板下方一段距离
    this._drawWaveBadge(ctx, panelX, panelY + panelH + 14, panelW, battle);
  }

  _drawTopHud(ctx, w, h, battle) {
    ctx.save();

    // 顶部中央：关卡信息（位面 + stage）
    const planeName = battle.plane?.name ? `${battle.plane.name} · ` : '';
    const stageName = battle.stage?.stageId || '';
    const titleText = `${planeName}${stageName}`;
    ctx.font = 'bold 16px sans-serif';
    const titleW = ctx.measureText(titleText).width;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    this._roundRect(ctx, w / 2 - titleW / 2 - 24, 20, titleW + 48, 34, 6);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(titleText, w / 2, 37);

    // Boss 阶段标签（仅 boss 关 + 多管血）：标题框右侧，红底白字
    if (battle.stage?.type === 'boss' && battle.bossPhaseCount > 1) {
      const totalPhases = battle.bossPhaseCount;
      const currentPhase = (battle.bossPhaseIndex || 0) + 1;
      const phaseText = `Boss 阶段 ${currentPhase}/${totalPhases}`;
      ctx.font = 'bold 12px sans-serif';
      const phaseW = ctx.measureText(phaseText).width;
      const padX = 8, badgeH = 22;
      const bx = w / 2 + titleW / 2 + 24 + 8; // 标题框右边界 + 8px
      const by = 26;
      ctx.fillStyle = 'rgba(231,76,60,0.9)';
      this._roundRect(ctx, bx, by, phaseW + padX * 2, badgeH, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,200,200,0.6)';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, phaseW + padX * 2 - 1, badgeH - 1);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(phaseText, bx + (phaseW + padX * 2) / 2, by + badgeH / 2);
    }

    // 右上功能按钮区：3 个 70×30（AUTO / 倍速 / 暂停）—— 退出入口放在暂停弹窗内
    const btns = [
      { action: 'auto',  label: battle.autoBattle ? 'AUTO●' : 'AUTO', color: battle.autoBattle ? '#27ae60' : 'rgba(0,0,0,0.6)' },
      { action: 'speed', label: `${battle.speedMode}x`, color: 'rgba(0,0,0,0.6)' },
      { action: 'pause', label: battle.paused ? '▶' : '❚❚', color: 'rgba(0,0,0,0.6)' },
    ];
    const btnW = 70, btnH = 30, btnGap = 8;
    const totalBtnW = btns.length * btnW + (btns.length - 1) * btnGap;
    let bx = w - totalBtnW - 20;
    const by = 22;
    battle.hudBtnRects = [];
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i];
      battle.hudBtnRects.push({ x: bx, y: by, w: btnW, h: btnH, action: b.action });
      ctx.fillStyle = b.color;
      this._roundRect(ctx, bx, by, btnW, btnH, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, btnW - 1, btnH - 1);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, bx + btnW / 2, by + btnH / 2);
      bx += btnW + btnGap;
    }

    // === AUTO 按钮下方：总伤害面板（「总伤害：xxxx」） ===
    {
      const panelX = w - totalBtnW - 20;   // 和 3 个按钮左对齐
      const panelY = by + btnH + 8;
      const panelW = totalBtnW;
      const panelH = 40;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      this._roundRect(ctx, panelX, panelY, panelW, panelH, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,215,0,0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(panelX + 0.5, panelY + 0.5, panelW - 1, panelH - 1);

      // 标签
      ctx.fillStyle = '#ffd700';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('总伤害', panelX + 10, panelY + 6);

      // 数值：右对齐、大字体
      const total = Math.max(0, Math.floor(battle.totalDamageDealt || 0));
      // 千分位格式化
      const fmt = total.toLocaleString('zh-CN');
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmt, panelX + panelW - 10, panelY + panelH / 2 + 4);
    }

    ctx.restore();
  }

  _drawFloatingTexts(ctx, w, h, battle) {
    for (const ft of battle.floatingTexts) {
      const alpha = 1 - ft.elapsed / ft.life;
      const liftY = ft.y - (ft.elapsed / ft.life) * 80;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = 'bold 90px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(ft.text, ft.x, liftY);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, liftY);
      ctx.restore();
    }
  }

  _drawModal(ctx, w, h, battle) {
    // 暂停弹窗（优先级最高，覆盖所有其他模态）
    if (battle.paused) {
      // 背景遮罩
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(0, 0, w, h);
      // 面板
      const panelW = 720, panelH = 260;
      const px = (w - panelW) / 2, py = (h - panelH) / 2;
      ctx.fillStyle = 'rgba(20,25,50,0.95)';
      ctx.fillRect(px, py, panelW, panelH);
      ctx.strokeStyle = '#87cefa';
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 0.5, py + 0.5, panelW - 1, panelH - 1);
      // 标题
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 32px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('战斗已暂停', w / 2, py + 30);
      ctx.fillStyle = '#aaa';
      ctx.font = '14px sans-serif';
      ctx.fillText('（本关进度：已保存配置；关闭弹窗后可继续战斗）', w / 2, py + 80);

      // 三个按钮（布局与 _getPauseDialogRects 完全一致）
      const rects = (typeof battle._getPauseDialogRects === 'function')
        ? battle._getPauseDialogRects()
        : [];
      const labels = { resume: '▶ 继续', restart: '⟲ 重新开始', exit: '← 退出' };
      const colors = { resume: '#27ae60', restart: '#f39c12', exit: '#c0392b' };
      for (const r of rects) {
        ctx.fillStyle = colors[r.action] || '#555';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 16px sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(labels[r.action] || r.action, r.x + r.w / 2, r.y + r.h / 2);
      }
      ctx.restore();
      return;
    }

    if (battle.phase === 'victory') {
      this._drawSettlementBanner(ctx, w, h, '胜利！', '#27ae60', battle, true);
    } else if (battle.phase === 'defeat') {
      this._drawSettlementBanner(ctx, w, h, '失败', '#e74c3c', battle, false);
    } else if (battle.phase === 'timeout') {
      this._drawSettlementBanner(ctx, w, h, '行动数耗尽！', '#e74c3c', battle, false);
    } else if (battle.phase === 'boss_phase_break') {
      // Boss 管血切换横幅：双行 + 渐入渐出
      const totalPhases = battle.bossPhaseCount || 1;
      const currentPhase = (battle.bossPhaseIndex || 0) + 1; // 1-based 当前阶段（已切换后）
      const brokenPhase = currentPhase - 1;                  // 刚击破的管血（1-based）
      // 渐入渐出：1500ms 总时长，前 250ms 淡入，后 250ms 淡出
      const t = battle.phaseTimer || 0;
      let a;
      if (t < 250) a = t / 250;
      else if (t > 1250) a = Math.max(0, 1 - (t - 1250) / 250);
      else a = 1;
      ctx.save();
      ctx.globalAlpha = a;
      // 半透明黑底横幅
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(0, h / 2 - 60, w, 120);
      // 金色顶部分隔线
      ctx.fillStyle = '#f1c40f';
      ctx.fillRect(0, h / 2 - 60, w, 2);
      ctx.fillRect(0, h / 2 + 58, w, 2);
      // 第一行：击破 Boss 第 X 管血
      ctx.fillStyle = '#f1c40f';
      ctx.font = 'bold 38px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`击破 Boss 第 ${brokenPhase} 管血`, w / 2, h / 2 - 18);
      // 第二行：Boss 进入阶段 X / Y
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(`Boss 进入阶段 ${currentPhase} / ${totalPhases}`, w / 2, h / 2 + 24);
      ctx.restore();
    } else if (battle.phase === 'wave_transition') {
      // 切波提示横幅：显示即将开始的波次
      const waves = battle.waves || [];
      const total = waves.length;
      const cur = Math.min(total, Math.max(1, (battle.currentWaveIndex || 0) + 1));
      if (total > 1) {
        // 渐入渐出：前 250ms 淡入，中间停留，后 250ms 淡出（总 800ms）
        const t = battle.phaseTimer || 0;
        let a;
        if (t < 250) a = t / 250;
        else if (t > 550) a = Math.max(0, 1 - (t - 550) / 250);
        else a = 1;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, h / 2 - 50, w, 100);
        ctx.fillStyle = '#b0ff7a';
        ctx.font = 'bold 36px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`当前波次 ${cur}/${total}`, w / 2, h / 2);
        ctx.restore();
      }
    } else if (battle.phase === 'intro') {
      const alpha = Math.min(1, battle.phaseTimer / 400);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 32px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${battle.plane?.name || ''} · ${battle.stage?.stageId || ''}`, w / 2, h / 2);
      ctx.restore();
    }
  }

  _drawCenterBanner(ctx, w, h, text, color) {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(0, h / 2 - 60, w, 120);
    ctx.fillStyle = color;
    ctx.font = 'bold 48px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, w / 2, h / 2 + 16);
    ctx.restore();
  }

  /**
   * 结算横幅：胜利/失败显示金币收益详情
   * 显示基础金币、连胜奖励、关卡加成、利息、总收益
   */
  _drawSettlementBanner(ctx, w, h, text, color, battle, isVictory) {
    ctx.save();
    const cx = w / 2, cy = h / 2;
    // 半透明黑底
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    ctx.fillRect(0, cy - 120, w, 240);
    // 主标题
    ctx.fillStyle = color;
    ctx.font = 'bold 48px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy - 70);

    // 副信息
    ctx.fillStyle = '#fff';
    ctx.font = '14px sans-serif';
    ctx.fillText(`关卡: ${battle.stage?.stageId || '-'} · 位面: ${battle.plane?.name || '-'}`, cx, cy - 30);

    // 金币收益明细
    if (isVictory && battle._lastCoinGain) {
      const g = battle._lastCoinGain;
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#bbb';
      let yPos = cy + 0;
      const lines = [
        `基础金币: +${g.base}`,
        `连胜奖励: +${g.streak}`,
        g.stageType === 'elite' ? `精英加成: +${g.stageType === 'elite' ? 2 : 0}` : null,
        g.stageType === 'boss' ? `BOSS击杀: +5` : null,
        `利息: +${g.interest}`,
      ].filter(Boolean);
      ctx.textAlign = 'right';
      for (const line of lines) {
        ctx.fillText(line, cx - 30, yPos);
        yPos += 18;
      }
      // 总收益
      ctx.fillStyle = '#f1c40f';
      ctx.font = 'bold 22px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`总收益: +${g.total} 金币`, cx + 30, cy + 30);
      // 当前金币
      ctx.fillStyle = '#fff';
      ctx.font = '13px sans-serif';
      ctx.fillText(`当前金币: ${battle.profile?.coins ?? '-'}`, cx + 30, cy + 55);
    } else {
      // 失败：显示扣血信息
      ctx.fillStyle = '#fff';
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      if (battle._lastPenalty != null) {
        ctx.fillText(`驾驶员扣除: -${battle._lastPenalty} HP`, cx, cy + 10);
      }
      ctx.fillStyle = '#bbb';
      ctx.font = '12px sans-serif';
      ctx.fillText('继续前进至商店与下一关...', cx, cy + 40);
    }
    ctx.restore();
  }

  /**
   * 攻击特效：根据 tank.school 决定特效类型
   *  - direct (直伤)：火线 —— 坦克→敌人 橙红渐变光束+粒子尾迹
   *  - break  (击破)：蓝白闪电贯穿 + 电弧火花
   *  - dot    (DoT)  : 敌人周围生成紫色毒圈+粒子扩散
   */
  _drawAttackEffects(ctx, w, h, battle) {
    const anim = battle.currentAnimation;
    if (!anim) return;
    const duration = anim.duration || 800;
    const t = anim.elapsed || 0;
    const progress = clamp(t / duration, 0, 1); // 0~1
    const easeP = easeOutCubic(progress);

    // ========= 敌人攻击特效 =========
    if (anim.type === 'enemy_attack') {
      this._drawEnemyAttackEffect(ctx, w, h, battle, anim, progress, easeP);
      return;
    }
    if (anim.type === 'enemy_buff') {
      this._drawEnemyBuffEffect(ctx, w, h, battle, anim, progress);
      return;
    }

    // 只处理玩家攻击和终结技
    if (anim.type !== 'player_attack' && anim.type !== 'ultimate') return;

    const tank = anim.tank;
    const targets = anim.targets || [];

    if (!tank || !battle.tankRects) return;
    // 发射源：主战/辅战
    const isMain = tank.slot === 'main' || (!tank.slot && anim.tankSlot === 'main');
    const srcRect = isMain ? battle.tankRects.main : battle.tankRects.support;
    if (!srcRect) return;
    const sx = srcRect.cx;
    const sy = srcRect.cy;
    const school = tank.school || anim.school || 'direct';

    // 遍历目标逐个画特效
    for (const target of targets) {
      const enemyPos = battle.enemyRects && battle.enemyRects[target?.uid];
      if (!enemyPos) continue;
      const tx = enemyPos.cx;
      const ty = enemyPos.cy;

      if (school === 'direct') {
        // ===== 直伤：火线（按调色板取色，如 TC-01 金色） =====
        const pal = getTankPalette(tank.id);
        this._drawFireLine(ctx, sx, sy, tx, ty, easeP, pal);
      } else if (school === 'break') {
        // ===== 击破：闪电贯穿（按调色板取色，如 TC-02 浅紫白水晶电） =====
        const pal = getTankPalette(tank.id);
        this._drawLightning(ctx, sx, sy, tx, ty, easeP, pal);
        // 击破动画末尾额外命中闪光
        if (progress > 0.7 && anim.anyBreak) {
          this._drawBreakImpact(ctx, tx, ty, progress, pal);
        }
      } else if (school === 'dot') {
        // ===== DoT：毒素圈（按调色板取色，如 TC-03 薄荷绿+金藤蔓毒） =====
        const pal = getTankPalette(tank.id);
        this._drawPoisonRing(ctx, tx, ty, easeP, progress, pal);
      } else if (school === 'heal' || school === 'shield') {
        // ===== 治疗/护盾辅助：无弹道，仅命中点治疗光/盾圈 =====
        // 辅助坦克目标是 ally，此时 targets 可能是空数组，跳过本循环
      }
    }

    // 辅助：治疗/护盾 → 在玩家侧画治疗光/护盾圈
    if ((school === 'heal' || school === 'shield') && battle.tankRects) {
      const mainR = battle.tankRects.main;
      const supportR = battle.tankRects.support;
      const playerCx = mainR ? (mainR.cx + (supportR ? (supportR.cx - mainR.cx) * 0.5 : 0)) : (w * 0.25);
      const playerCy = mainR ? (mainR.cy + (supportR ? (supportR.cy - mainR.cy) * 0.5 : 0)) : (h * 0.6);
      const pal = getTankPalette(tank.id);
      if (school === 'heal') {
        this._drawHealAura(ctx, playerCx, playerCy, progress, pal);
      } else {
        this._drawShieldImpact(ctx, playerCx, playerCy, progress, pal);
      }
    }

    // 终结技全屏光晕
    if (anim.type === 'ultimate') {
      ctx.save();
      ctx.globalAlpha = (1 - Math.abs(progress - 0.5) * 2) * 0.35;
      const grad = ctx.createRadialGradient(w/2, h/2, 100, w/2, h/2, Math.max(w,h)*0.7);
      grad.addColorStop(0, tank.art?.color || '#f1c40f');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  /**
   * 敌人攻击特效：
   *   - 普通怪：暗红炮弹冲击
   *   - 精英：紫绿毒液/水晶刺
   *   - BOSS：黑红尖刺炮 + 血光冲击环
   * 方向：从敌人位置 → 我方玩家区（主辅坦克之间的中点）
   */
  _drawEnemyAttackEffect(ctx, w, h, battle, anim, p, easeP) {
    const enemy = anim.enemy;
    if (!enemy || !battle.enemyRects || !battle.tankRects) return;
    const enemyPos = battle.enemyRects[enemy.uid];
    const mainR = battle.tankRects.main;
    const supportR = battle.tankRects.support;
    if (!enemyPos || !mainR) return;

    // 玩家命中点：主辅坦中间（更偏向主坦）
    const targetCx = mainR.cx + (supportR ? (supportR.cx - mainR.cx) * 0.35 : 0);
    const targetCy = mainR.cy + (supportR ? (supportR.cy - mainR.cy) * 0.35 : 0);
    const sx = enemyPos.cx;
    const sy = enemyPos.cy;
    const tx = targetCx;
    const ty = targetCy;

    const isBoss = enemy.isBoss;
    const isElite = !isBoss && enemy.type === 'elite';

    if (isBoss) {
      // BOSS：黑红尖刺炮 → 血光冲击环
      const pal = {
        crystal: '#ff5566',
        crystalDark: '#7a0f1f',
        crystalLight: '#ffd1d9',
        pattern: '#2a0610',
        body: '#1c0509',
        bodyDark: '#0a0204',
      };
      this._drawSpikeProjectile(ctx, sx, sy, tx, ty, p, pal);
      if (p > 0.6) this._drawBloodImpact(ctx, tx, ty, p, pal);
    } else if (isElite) {
      // 精英：毒液腐蚀束 / 紫晶散射
      const kind = (enemy.baseStats?.school === 'dot') ? 'poison' : 'crystal';
      if (kind === 'poison') {
        const pal = {
          crystal: '#b0ff7a',
          crystalDark: '#3d6b21',
          crystalLight: '#e2ffd6',
          pattern: '#70a84f',
          body: '#244118',
          bodyDark: '#12220a',
        };
        this._drawPoisonBeam(ctx, sx, sy, tx, ty, p, pal);
        if (p > 0.6) this._drawPoisonRing(ctx, tx, ty, easeP, p, pal);
      } else {
        const pal = {
          crystal: '#d1a3ff',
          crystalDark: '#5e2ea6',
          crystalLight: '#f4e6ff',
          pattern: '#8c5bd1',
          body: '#281746',
          bodyDark: '#130922',
        };
        this._drawCrystalBurst(ctx, sx, sy, tx, ty, p, pal);
        if (p > 0.6) this._drawBreakImpact(ctx, tx, ty, p, pal);
      }
    } else {
      // 普通怪：暗红炮弹
      const pal = {
        crystal: '#ff8a5a',
        crystalDark: '#7a3619',
        crystalLight: '#ffd7bf',
        pattern: '#c96334',
        body: '#3b1a0b',
        bodyDark: '#1c0c05',
      };
      this._drawShellProjectile(ctx, sx, sy, tx, ty, p, pal);
      if (p > 0.6) this._drawShellImpact(ctx, tx, ty, p, pal);
    }
  }

  _drawEnemyBuffEffect(ctx, w, h, battle, anim, p) {
    const enemy = anim.enemy;
    if (!enemy || !battle.enemyRects) return;
    const pos = battle.enemyRects[enemy.uid];
    if (!pos) return;
    ctx.save();
    const alpha = p < 0.3 ? p / 0.3 : 1 - (p - 0.3) / 0.7;
    ctx.globalAlpha = Math.max(0, alpha);
    const color = enemy.isBoss ? '#ff4b6e' : (enemy.type === 'elite' ? '#a87bff' : '#f1c40f');
    // 上升光环
    for (let i = 0; i < 3; i++) {
      const rr = 30 + p * 60 + i * 12;
      ctx.strokeStyle = hexToRgba(color, 0.7 - i * 0.2);
      ctx.lineWidth = 3 - i;
      ctx.beginPath();
      ctx.arc(pos.cx, pos.cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 向上光点
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const px = pos.cx + Math.cos(ang) * (20 + p * 55);
      const py = pos.cy + Math.sin(ang) * (20 + p * 55) - p * 30;
      ctx.fillStyle = hexToRgba(color, 0.85);
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** 普通敌人：炮弹弹道（圆形弹头 + 尾迹）*/
  _drawShellProjectile(ctx, sx, sy, tx, ty, p, pal) {
    if (p < 0.05) return;
    let pp = Math.min(1, (p - 0.05) / 0.95);
    const dx = tx - sx, dy = ty - sy;
    const hx = sx + dx * pp;
    const hy = sy + dy * pp - Math.sin(pp * Math.PI) * 40; // 抛物线
    // 尾迹
    ctx.save();
    const trailAlpha = Math.min(1, pp * 2);
    ctx.globalAlpha = trailAlpha * 0.6;
    ctx.strokeStyle = hexToRgba(pal.crystalDark || '#6b2c11', 0.45);
    ctx.lineWidth = 30;
    ctx.lineCap = 'round';
    ctx.shadowBlur = 42;
    ctx.shadowColor = pal.crystal || '#ffa066';
    ctx.beginPath();
    const tailLen = 0.3;
    const sPp = Math.max(0, pp - tailLen);
    const sx2 = sx + dx * sPp;
    const sy2 = sy + dy * sPp - Math.sin(sPp * Math.PI) * 40;
    ctx.moveTo(sx2, sy2);
    ctx.quadraticCurveTo((sx + tx) / 2, (sy + ty) / 2 - 50, hx, hy);
    ctx.stroke();
    // 弹头（实心圆）
    ctx.globalAlpha = trailAlpha;
    ctx.fillStyle = pal.crystal || '#ff9965';
    ctx.shadowBlur = 60;
    ctx.shadowColor = pal.crystalLight || '#ffe3ce';
    ctx.beginPath();
    ctx.arc(hx, hy, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(hx - 9, hy - 9, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** 普通敌人命中：火星爆散 */
  _drawShellImpact(ctx, cx, cy, p, pal) {
    const ip = (p - 0.6) / 0.4;
    const alpha = Math.max(0, 1 - ip);
    ctx.save();
    ctx.globalAlpha = alpha;
    const color = pal.crystal || '#ff9965';
    // 冲击环
    for (let i = 0; i < 3; i++) {
      const rr = 30 + ip * (165 + i * 54);
      ctx.strokeStyle = hexToRgba(color, 0.85 - i * 0.25);
      ctx.lineWidth = 12 - i * 3;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 火星粒子
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const rr = 45 + ip * 165;
      const px = cx + Math.cos(ang) * rr;
      const py = cy + Math.sin(ang) * rr - ip * 45;
      ctx.fillStyle = i % 2 === 0 ? color : pal.crystalLight || '#ffcead';
      ctx.beginPath();
      ctx.arc(px, py, 12 * (1 - ip) + 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** BOSS：黑红尖刺弹（带尖刺外轮廓）*/
  _drawSpikeProjectile(ctx, sx, sy, tx, ty, p, pal) {
    if (p < 0.05) return;
    let pp = Math.min(1, (p - 0.05) / 0.95);
    const dx = tx - sx, dy = ty - sy;
    const hx = sx + dx * pp;
    const hy = sy + dy * pp - Math.sin(pp * Math.PI) * 50;
    ctx.save();
    const alpha = Math.min(1, pp * 1.8);
    ctx.globalAlpha = alpha * 0.8;
    // 血色尾迹（宽）
    ctx.strokeStyle = hexToRgba('#ff2a44', 0.45);
    ctx.lineWidth = 42;
    ctx.shadowBlur = 66;
    ctx.shadowColor = '#ff2a44';
    ctx.lineCap = 'round';
    ctx.beginPath();
    const sPp = Math.max(0, pp - 0.35);
    ctx.moveTo(sx + dx * sPp, sy + dy * sPp - Math.sin(sPp * Math.PI) * 50);
    ctx.quadraticCurveTo((sx + tx) / 2, (sy + ty) / 2 - 60, hx, hy);
    ctx.stroke();
    // 尖刺核：多边形
    ctx.translate(hx, hy);
    const ang = Math.atan2(dy, dx);
    ctx.rotate(ang);
    ctx.shadowBlur = 54;
    ctx.shadowColor = pal.crystal || '#ff2a44';
    const spikes = 8, outer = 45, inner = 21;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const rr = i % 2 === 0 ? outer : inner;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = pal.bodyDark || '#120205';
    ctx.fill();
    ctx.strokeStyle = pal.crystal || '#ff2a44';
    ctx.lineWidth = 6;
    ctx.stroke();
    // 血红核
    ctx.fillStyle = '#ff2a44';
    ctx.shadowBlur = 36;
    ctx.beginPath();
    ctx.arc(0, 0, 16.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** BOSS 命中：血光冲击环 */
  _drawBloodImpact(ctx, cx, cy, p, pal) {
    const ip = (p - 0.6) / 0.4;
    const alpha = Math.max(0, 1 - ip);
    ctx.save();
    ctx.globalAlpha = alpha * 0.9;
    // 血色冲击环
    for (let i = 0; i < 4; i++) {
      const rr = 45 + ip * (240 + i * 60);
      ctx.strokeStyle = hexToRgba('#ff2a44', 0.9 - i * 0.2);
      ctx.lineWidth = 15 - i * 3;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 溅射血点
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + ip * 0.5;
      const rr = 54 + ip * 240;
      const px = cx + Math.cos(ang) * rr;
      const py = cy + Math.sin(ang) * rr - ip * 60;
      ctx.fillStyle = i % 3 === 0 ? pal.crystalLight || '#ff9baa' : '#ff2a44';
      ctx.beginPath();
      ctx.arc(px, py, 15 * (1 - ip) + 6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** 精英毒：毒液腐蚀束（直线宽束 + 毒液溅射）*/
  _drawPoisonBeam(ctx, sx, sy, tx, ty, p, pal) {
    let alpha;
    if (p < 0.1) return;
    const np = (p - 0.1) / 0.9;
    if (np < 0.6) alpha = Math.min(1, np * 2.2);
    else alpha = 1 - (np - 0.6) / 0.4;
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const dx = tx - sx, dy = ty - sy;
    const headP = np < 0.6 ? (np / 0.6) : 1;
    const tailP = np < 0.6 ? 0 : (np - 0.6) / 0.4;
    const x0 = sx + dx * tailP, y0 = sy + dy * tailP;
    const x1 = sx + dx * headP, y1 = sy + dy * headP;
    // 外层毒液辉光
    ctx.strokeStyle = hexToRgba(pal.crystalDark || '#3d6b21', 0.45);
    ctx.lineWidth = 48;
    ctx.lineCap = 'round';
    ctx.shadowBlur = 54;
    ctx.shadowColor = pal.crystal || '#b0ff7a';
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.stroke();
    // 中层主色
    ctx.shadowBlur = 30;
    ctx.strokeStyle = pal.crystal || '#b0ff7a';
    ctx.lineWidth = 21;
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.stroke();
    // 内芯浅绿
    ctx.shadowBlur = 0;
    ctx.strokeStyle = pal.crystalLight || '#f1ffdf';
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }

  /** 精英水晶：紫晶散射 */
  _drawCrystalBurst(ctx, sx, sy, tx, ty, p, pal) {
    this._drawLightning(ctx, sx, sy, tx, ty, p, pal);
  }

  /** 治疗光（辅助坦克命中点）*/
  _drawHealAura(ctx, cx, cy, p, pal) {
    ctx.save();
    const alpha = p < 0.25 ? p / 0.25 : 1 - (p - 0.25) / 0.75;
    ctx.globalAlpha = Math.max(0, alpha);
    const color = pal.crystal || '#6ee7b7';
    for (let i = 0; i < 3; i++) {
      const rr = 30 + p * 60 + i * 14;
      ctx.strokeStyle = hexToRgba(color, 0.8 - i * 0.2);
      ctx.lineWidth = 3 - i * 0.6;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 中心十字星
    ctx.fillStyle = hexToRgba(color, 0.7);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + p * 2;
      const len = 40 * (1 - p * 0.4);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(-4, -len); ctx.lineTo(4, -len); ctx.lineTo(0, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  /** 护盾命中：半透明蓝盾圈 + 粒子 */
  _drawShieldImpact(ctx, cx, cy, p, pal) {
    ctx.save();
    const alpha = p < 0.25 ? p / 0.25 : 1 - (p - 0.25) / 0.75;
    ctx.globalAlpha = Math.max(0, alpha);
    const color = pal.crystal || '#90caf9';
    // 大盾：六边形
    const r = 60 + p * 30;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(p * 0.6);
    ctx.fillStyle = hexToRgba(color, 0.22);
    ctx.strokeStyle = hexToRgba(color, 0.85);
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // 环绕光点
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + p * 3;
      const rr = 50 + p * 45;
      ctx.fillStyle = hexToRgba(pal.crystalLight || '#e3f2fd', 0.9);
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawFireLine(ctx, sx, sy, tx, ty, p, pal) {
    // 起点有前摇延迟（p<0.1时不画），p在0.1~0.7时前进，p>0.7时消退
    let headP, tailP, alpha;
    if (p < 0.1) return;
    const normP = (p - 0.1) / 0.9;
    if (normP < 0.65) {
      headP = normP / 0.65;  // 0~1 推进
      tailP = Math.max(0, headP - 0.35);
      alpha = Math.min(1, headP * 3);
    } else {
      headP = 1;
      tailP = (normP - 0.65) / 0.35; // 从0推到1，尾巴收起
      alpha = 1 - tailP * 0.8;
    }
    if (alpha <= 0) return;

    ctx.save();
    ctx.globalAlpha = alpha;
    // 外层火光（粗，模糊）
    const dx = tx - sx, dy = ty - sy;
    const x0 = sx + dx * tailP, y0 = sy + dy * tailP;
    const x1 = sx + dx * headP, y1 = sy + dy * headP;

    ctx.lineCap = 'round';
    ctx.strokeStyle = hexToRgba(pal.crystalDark || '#d19d3c', 0.5);
    ctx.lineWidth = 14;
    ctx.shadowBlur = 20;
    ctx.shadowColor = pal.crystal || '#ffe071';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // 中层：水晶主色
    ctx.shadowBlur = 10;
    ctx.shadowColor = pal.crystalLight || '#fff7c9';
    ctx.strokeStyle = pal.crystal || '#ffe071';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // 内层白芯
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // 命中处火花爆散
    if (p > 0.65) {
      const hitA = (p - 0.65) / 0.35;
      ctx.globalAlpha = alpha * (1 - hitA);
      ctx.fillStyle = pal.crystalLight || '#fff';
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const rr = 10 + hitA * 28;
        ctx.beginPath();
        ctx.arc(tx + Math.cos(ang) * rr, ty + Math.sin(ang) * rr, 3 * (1 - hitA) + 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawLightning(ctx, sx, sy, tx, ty, p, pal) {
    // 闪电出现更快、更锐利、锯齿折线
    let alpha;
    if (p < 0.05) return;
    if (p < 0.55) {
      alpha = Math.min(1, (p - 0.05) * 2.5);
    } else {
      alpha = 1 - (p - 0.55) / 0.45;
    }
    if (alpha <= 0) return;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 生成锯齿路径
    const segments = 8;
    const jitter = 54;
    const points = [{ x: sx, y: sy }];
    for (let i = 1; i < segments; i++) {
      const lt = i / segments;
      const bx = sx + (tx - sx) * lt;
      const by = sy + (ty - sy) * lt;
      const jx = (Math.sin(i * 73.1 + this.t * 0.1) * 2 - 1) * jitter;
      const jy = (Math.cos(i * 51.7 + this.t * 0.1) * 2 - 1) * jitter;
      points.push({ x: bx + jx, y: by + jy });
    }
    points.push({ x: tx, y: ty });

    // 外层电晕（紫水晶深色）
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const outer = pal.crystalDark || '#7e73c2';
    ctx.strokeStyle = hexToRgba(outer, 0.35);
    ctx.lineWidth = 42;
    ctx.shadowBlur = 66;
    ctx.shadowColor = pal.crystal || '#cfd9ff';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();

    // 中层水晶主色
    ctx.shadowBlur = 30;
    ctx.shadowColor = '#fff';
    ctx.strokeStyle = pal.crystal || '#cfd9ff';
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();

    // 内芯白
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5.4;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();

    // 电弧分叉
    if (p > 0.25 && p < 0.7) {
      ctx.globalAlpha = alpha * 0.7;
      ctx.strokeStyle = hexToRgba(outer, 0.55);
      ctx.lineWidth = 6;
      for (let branch = 0; branch < 2; branch++) {
        const sIdx = 3 + branch * 2;
        if (sIdx >= points.length - 1) continue;
        const sp = points[sIdx];
        const ang = (branch === 0 ? -0.7 : 0.7) + (sIdx * 0.3);
        const len = 105;
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(sp.x + Math.cos(ang) * len, sp.y + Math.sin(ang) * len - 30);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawBreakImpact(ctx, cx, cy, p, pal) {
    ctx.save();
    const t0 = Math.max(0, (p - 0.7) / 0.3);
    ctx.globalAlpha = Math.max(0, 1 - t0);
    const color = pal.crystal || '#00e5ff';
    // 多重冲击环（调色板水晶色）
    for (let i = 0; i < 3; i++) {
      const rr = Math.max(1.5, 30 + t0 * (180 + i * 45));
      ctx.strokeStyle = hexToRgba(color, (0.85 - i * 0.22));
      ctx.lineWidth = 12 - i * 3;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 中心星形爆闪
    const spikes = 6;
    ctx.fillStyle = hexToRgba(color, 0.75);
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const ang = (i / (spikes * 2)) * Math.PI * 2 + this.t * 0.01;
      const rr = Math.max(1.5, i % 2 === 0 ? 105 * (1 - t0) + 24 : 42 * (1 - t0) + 9);
      const px = cx + Math.cos(ang) * rr;
      const py = cy + Math.sin(ang) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawPoisonRing(ctx, cx, cy, easeP, rawP, pal) {
    ctx.save();
    let alpha;
    if (rawP < 0.8) alpha = Math.min(1, easeP * 1.6);
    else alpha = 1 - (rawP - 0.8) / 0.2;
    ctx.globalAlpha = Math.max(0, alpha);

    const baseR = 168 + easeP * 54;
    const ringColor = pal.bodyDark || '#9ed296';   // 薄荷绿深
    const particleColor = pal.pattern || '#d9c159'; // 金藤蔓色
    const accentColor = pal.crystal || '#fff5b8';   // 水晶黄

    // 三层毒素圈（逆时针/顺时针反向旋转）
    for (let k = 0; k < 3; k++) {
      const r = baseR + k * 27;
      const baseA = this.t * 0.004 * (k % 2 === 0 ? 1 : -1.3) + k;
      const col = hexToRgba(ringColor, 0.75 - k * 0.18);
      ctx.strokeStyle = col;
      ctx.lineWidth = 12 - k * 2.1;
      ctx.setLineDash([18, 12]);
      ctx.lineDashOffset = this.t * 0.06 * (k + 1);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // 环上粒子（金色藤蔓点 + 薄荷绿晶体）
      for (let j = 0; j < 5; j++) {
        const ang = baseA + (j / 5) * Math.PI * 2;
        const px = cx + Math.cos(ang) * r;
        const py = cy + Math.sin(ang) * r;
        ctx.fillStyle = j % 2 === 0 ? hexToRgba(particleColor, 0.85 - k * 0.2) : hexToRgba(accentColor, 0.85 - k * 0.2);
        ctx.beginPath();
        ctx.arc(px, py, 9 + (k === 0 ? 4.5 : 0), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 中心毒液溅起
    if (rawP > 0.35) {
      const splash = (rawP - 0.35) / 0.65;
      ctx.globalAlpha *= (1 - splash);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const rr = 60 + splash * 135;
        const px = cx + Math.cos(ang) * rr;
        const py = cy + Math.sin(ang) * rr - splash * 30;
        ctx.fillStyle = particleColor;
        ctx.beginPath();
        ctx.arc(px, py, 12 * (1 - splash) + 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /**
   * 全局屏幕级特效：BREAK闪光、屏幕震动、暴击抖动
   */
  _drawGlobalEffects(ctx, w, h, battle) {
    if (!battle.effects) return;

    for (const fx of battle.effects) {
      const dur = fx.duration || 500;
      const t = fx.elapsed || 0;
      const p = clamp(t / dur, 0, 1);

      if (fx.type === 'break_flash') {
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - p) * 0.6;
        ctx.fillStyle = '#00ffff';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      } else if (fx.type === 'crit_shake') {
        // 暴击震动通过 canvas 平移做效果
        const amp = fx.amplitude || 3;
        const shake = Math.sin(t * 0.3) * amp * (1 - p);
        ctx.save();
        ctx.translate(shake, shake * 0.7);
        // 注意：这里我们不 restore，让震动影响后续绘制的飘字（但影响极小）
        ctx.restore();
      }
    }
  }

  _drawBar(ctx, x, y, w, h, ratio, color, bgColor) {
    ratio = clamp(ratio, 0, 1);
    ctx.save();
    ctx.fillStyle = bgColor;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w * ratio, h);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
}

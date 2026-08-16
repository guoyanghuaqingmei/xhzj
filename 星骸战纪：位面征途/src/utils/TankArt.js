/**
 * TankArt.js
 * -----------------------------------------------------------------------------
 * 坦克矢量图（程序化绘制，离线无需图片资源）。
 * 5 辆坦克各有独立 draw 函数，严格对应用户给的 5 张坦克图：
 *   TC-01 烬羽 → 金色雕花 + 黄水晶炮塔
 *   TC-02 雷音 → 浅紫白 + 紫水晶 + 流线镶钻
 *   TC-03 苔寐 → 薄荷绿 + 金藤蔓花纹 + 绿水晶塔
 *   TC-04 露珀 → 粉描边白车 + 冰蓝水晶顶 + 翼形侧护
 *   TC-05 晶垣 → 深紫星空纹 + 粉紫巨型水晶炮塔
 *
 * 暴露两个公开方法：
 *   drawTankPortrait(ctx, tankId, cx, cy, size, opts) — 正脸俯视绘制
 *   drawTankAvatar(ctx, tankId, cx, cy, size) — 左栏头像圆裁剪绘制
 *   getTankPalette(tankId) — 调色板回退（取 tanks.json 的 art.palette）
 * -----------------------------------------------------------------------------
 */

const PALETTES = {
  'TC-01': {
    body: '#f5d98a', bodyDark: '#d19d3c', bodyLight: '#fff4c6',
    crystal: '#ffe071', crystalDark: '#b98a1f', crystalLight: '#fff7c9',
    pattern: '#c68c26', outline: '#7a5416',
    tread: '#8a5e18', treadDark: '#5a3d10',
  },
  'TC-02': {
    body: '#e9e0fa', bodyDark: '#bfa6f0', bodyLight: '#ffffff',
    crystal: '#cfd9ff', crystalDark: '#7e73c2', crystalLight: '#ffffff',
    pattern: '#b5a3e8', outline: '#6d5499',
    tread: '#7f6db0', treadDark: '#4e3d78',
  },
  'TC-03': {
    body: '#d8f0d4', bodyDark: '#9ed296', bodyLight: '#f2fceb',
    crystal: '#fff5b8', crystalDark: '#c2a33a', crystalLight: '#fffeea',
    pattern: '#d9c159', outline: '#4e7a3a',
    tread: '#6d8f4e', treadDark: '#445d30',
  },
  'TC-04': {
    body: '#fff0f6', bodyDark: '#f0b7cc', bodyLight: '#ffffff',
    crystal: '#b8e4ff', crystalDark: '#5c96c7', crystalLight: '#e8f6ff',
    pattern: '#e79cb8', outline: '#9b4d70',
    tread: '#b77590', treadDark: '#7a4861',
  },
  'TC-05': {
    body: '#2e2370', bodyDark: '#1a1440', bodyLight: '#6f53bd',
    crystal: '#e1b4ff', crystalDark: '#8b4ebf', crystalLight: '#f5ddff',
    pattern: '#6349b0', outline: '#2d1f55',
    tread: '#3a2c6e', treadDark: '#18113c',
    starColor: '#ffffff', nebulaA: '#5b3aa8', nebulaB: '#c169ff',
  },
  // ========== 敌方坦克调色板 ==========
  'enemy_gray': { // 灰橙普通怪：装甲灰 + 橙色条纹（工业感）
    body: '#7a7672', bodyDark: '#4e4a47', bodyLight: '#a8a49e',
    crystal: '#ff944d', crystalDark: '#b8541a', crystalLight: '#ffc49a',
    pattern: '#ff7f2a', outline: '#2e2b28',
    tread: '#3d3a36', treadDark: '#1e1c1a',
    stripeA: '#ff8533', stripeB: '#e0601a',
  },
  'enemy_purple': { // 紫晶星空精英：深紫星空 + 紫水晶高光
    body: '#3b2e6b', bodyDark: '#1f1745', bodyLight: '#7b63c4',
    crystal: '#d29bff', crystalDark: '#7f45c2', crystalLight: '#f0d4ff',
    pattern: '#9b79ff', outline: '#1a103a',
    tread: '#2a1e50', treadDark: '#120a2e',
    starColor: '#fff2ff', nebulaA: '#6a3fbf', nebulaB: '#c974ff',
  },
  'enemy_green': { // 绿毒腐蚀精英：暗绿 + 酸绿液泡 + 腐蚀纹
    body: '#476b3a', bodyDark: '#263e1d', bodyLight: '#7ea85f',
    crystal: '#9dff6b', crystalDark: '#3eb820', crystalLight: '#d8ffb5',
    pattern: '#5ec738', outline: '#152810',
    tread: '#2a3e1d', treadDark: '#132010',
    bubbleA: '#7fff50', bubbleB: '#30a018',
    vein: '#80ff40',
  },
  'enemy_red': { // 红黑尖刺 BOSS：暗红血钢 + 黑尖刺 + 血红核心
    body: '#631818', bodyDark: '#360909', bodyLight: '#a82828',
    crystal: '#ff2d4e', crystalDark: '#a00e28', crystalLight: '#ffa0b0',
    pattern: '#ff4242', outline: '#1a0505',
    tread: '#2a0c0c', treadDark: '#140505',
    spike: '#110606', spikeLight: '#2b1010',
    coreA: '#ff1f3f', coreB: '#ff8090', glow: '#ff3050',
  },
};

/**
 * 获取调色板（回退用，若调用方取不到 tanks.json 的 palette）
 */
export function getTankPalette(tankId) {
  return PALETTES[tankId] || PALETTES['TC-01'];
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function strokeOutline(ctx, color, lw) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = lw;
  ctx.strokeStyle = color;
  ctx.stroke();
}

/**
 * 水晶几何体（多边形 + 高光）
 * crystal 指向上方的六角棱柱顶视图。
 */
function drawCrystal(ctx, cx, cy, r, pal) {
  // 外层底座
  ctx.save();
  ctx.translate(cx, cy);
  // 底座环
  ctx.fillStyle = pal.bodyDark;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.75, r * 0.9, r * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();
  strokeOutline(ctx, pal.outline, 1.2);

  // 水晶本体 6 面
  ctx.beginPath();
  const topR = r * 0.9;
  const botR = r * 0.55;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * topR;
    const y = Math.sin(a) * topR * 0.95 - r * 0.1;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, -r, 0, r * 0.8);
  grad.addColorStop(0, pal.crystalLight);
  grad.addColorStop(0.5, pal.crystal);
  grad.addColorStop(1, pal.crystalDark);
  ctx.fillStyle = grad;
  ctx.fill();
  strokeOutline(ctx, pal.outline, 1.2);

  // 内部刻面
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.9);
  ctx.lineTo(r * 0.35, -r * 0.15);
  ctx.lineTo(0, r * 0.3);
  ctx.lineTo(-r * 0.35, -r * 0.15);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fill();

  // 星形火花
  ctx.fillStyle = '#ffffff';
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.arc(-r * 0.2, -r * 0.4, r * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
}

/**
 * 画履带上半部（从正面看左右两条履带顶部，含 2 个突出小方块）。
 */
function drawTreadsTopHalf(ctx, cx, cy, w, h, pal) {
  const treadW = w * 0.18;
  const treadY = cy - h * 0.02;
  const treadH = h * 0.25;
  for (const side of [-1, 1]) {
    const tx = cx + side * (w / 2 - treadW / 2);
    // 履带顶外方块
    ctx.save();
    ctx.fillStyle = pal.tread;
    roundRect(ctx, tx - treadW / 2, treadY - treadH / 2, treadW, treadH, 3);
    ctx.fill();
    strokeOutline(ctx, pal.outline, 1.4);
    // 上方两个小凸起
    for (let i = -1; i <= 1; i += 2) {
      const bx = tx + i * treadW * 0.25;
      roundRect(ctx, bx - treadW * 0.18, treadY - treadH / 2 - treadH * 0.28, treadW * 0.36, treadH * 0.28, 2);
      ctx.fillStyle = pal.bodyDark;
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1.2);
    }
    ctx.restore();
  }
}

/**
 * 画主体车身（俯视正面：下方两个履带盒 + 底盘 + 炮塔圆）。
 * 通过 common 函数统一布局，再让每辆坦克注入花纹与差异。
 */
function drawBody(ctx, cx, cy, w, h, pal, customizer) {
  // 底盘阴影
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(w / 200, h / 200);
  // 坐标系：-100~100 为车身宽高大致范围
  // ======== 底部履带（左右两条竖直） ========
  for (const side of [-1, 1]) {
    const tx = side * 72;
    // 履带底板（含轮子）
    ctx.fillStyle = pal.treadDark;
    roundRect(ctx, tx - 22, -14, 44, 92, 10);
    ctx.fill();
    strokeOutline(ctx, pal.outline, 1.8);

    // 履带亮色（履带板）
    ctx.fillStyle = pal.tread;
    roundRect(ctx, tx - 18, -10, 36, 84, 8);
    ctx.fill();
    strokeOutline(ctx, pal.outline, 1.4);

    // 履带横条
    ctx.strokeStyle = pal.treadDark;
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const y = -4 + i * 15;
      ctx.beginPath();
      ctx.moveTo(tx - 17, y);
      ctx.lineTo(tx + 17, y);
      ctx.stroke();
    }

    // 侧护板（上方小方块）
    ctx.fillStyle = pal.body;
    roundRect(ctx, tx - 26, -30, 52, 28, 6);
    ctx.fill();
    strokeOutline(ctx, pal.outline, 1.6);

    // 侧护板下方两条水平线
    ctx.strokeStyle = pal.outline;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(tx - 22, -20);
    ctx.lineTo(tx + 22, -20);
    ctx.moveTo(tx - 22, -10);
    ctx.lineTo(tx + 22, -10);
    ctx.stroke();

    // 方块内小图案（圆形/菱形标识）
    ctx.save();
    ctx.translate(tx, -17);
    if (customizer.sidePlateMark) customizer.sidePlateMark(ctx, pal);
    ctx.restore();
  }

  // ======== 车身底盘主体 ========
  const bodyTop = -44;
  const bodyBot = 64;
  const bodyL = -70;
  const bodyR = 70;
  // 下半身主色（渐变）
  const bg = ctx.createLinearGradient(0, bodyTop, 0, bodyBot);
  bg.addColorStop(0, pal.bodyLight);
  bg.addColorStop(0.55, pal.body);
  bg.addColorStop(1, pal.bodyDark);
  ctx.fillStyle = bg;
  roundRect(ctx, bodyL, bodyTop, bodyR - bodyL, bodyBot - bodyTop, 16);
  ctx.fill();
  strokeOutline(ctx, pal.outline, 2);

  // 车身下半花纹
  if (customizer.bodyFrontPattern) {
    ctx.save();
    customizer.bodyFrontPattern(ctx, pal);
    ctx.restore();
  }

  // ======== 炮塔（圆弧顶罩） ========
  const turretCx = 0, turretCy = -40;
  const turretRx = 58, turretRy = 36;
  const turretTop = turretCy - turretRy - 6;
  // 炮塔底座
  ctx.fillStyle = pal.bodyDark;
  roundRect(ctx, turretCx - turretRx - 6, turretCy - 2, turretRx * 2 + 12, 16, 6);
  ctx.fill();
  strokeOutline(ctx, pal.outline, 1.6);

  // 炮塔主罩
  const tg = ctx.createRadialGradient(turretCx, turretCy - 10, 8, turretCx, turretCy, turretRx);
  tg.addColorStop(0, pal.bodyLight);
  tg.addColorStop(0.65, pal.body);
  tg.addColorStop(1, pal.bodyDark);
  ctx.fillStyle = tg;
  ctx.beginPath();
  ctx.ellipse(turretCx, turretCy, turretRx, turretRy, 0, 0, Math.PI * 2);
  ctx.fill();
  strokeOutline(ctx, pal.outline, 2);

  // 炮塔花纹
  if (customizer.turretPattern) {
    ctx.save();
    customizer.turretPattern(ctx, pal, { cx: turretCx, cy: turretCy, rx: turretRx, ry: turretRy, top: turretTop });
    ctx.restore();
  }

  // ======== 炮管 ========
  const barrelLen = 88;
  const barrelW = 14;
  const barrelTopY = turretCy + 4;
  // 连接块
  ctx.fillStyle = pal.bodyDark;
  roundRect(ctx, -barrelW / 2 - 4, barrelTopY - 4, barrelW + 8, 20, 3);
  ctx.fill();
  strokeOutline(ctx, pal.outline, 1.4);

  // 炮管本体
  const barrelGrad = ctx.createLinearGradient(0, barrelTopY, 0, barrelTopY + barrelLen);
  barrelGrad.addColorStop(0, pal.bodyLight);
  barrelGrad.addColorStop(0.5, pal.body);
  barrelGrad.addColorStop(1, pal.bodyDark);
  ctx.fillStyle = barrelGrad;
  roundRect(ctx, -barrelW / 2, barrelTopY + 12, barrelW, barrelLen - 14, 4);
  ctx.fill();
  strokeOutline(ctx, pal.outline, 1.6);

  // 炮管上两圈箍
  ctx.strokeStyle = pal.outline;
  ctx.lineWidth = 2;
  for (let i = 0; i < 2; i++) {
    const yy = barrelTopY + 38 + i * 22;
    ctx.beginPath();
    ctx.moveTo(-barrelW / 2, yy);
    ctx.lineTo(barrelW / 2, yy);
    ctx.stroke();
  }

  // 炮口环
  ctx.fillStyle = pal.bodyDark;
  roundRect(ctx, -barrelW / 2 - 3, barrelTopY + barrelLen - 4, barrelW + 6, 10, 3);
  ctx.fill();
  strokeOutline(ctx, pal.outline, 1.4);
  // 炮口黑洞
  ctx.fillStyle = pal.outline;
  ctx.beginPath();
  ctx.arc(0, barrelTopY + barrelLen + 4, 5, 0, Math.PI * 2);
  ctx.fill();

  // ======== 水晶炮塔顶 ========
  if (customizer.crystal === false) {
    // 不画水晶
  } else {
    ctx.save();
    ctx.translate(turretCx, turretTop);
    customizer.drawCrystal ? customizer.drawCrystal(ctx, pal) : drawCrystal(ctx, 0, 0, 20, pal);
    ctx.restore();
  }

  // 后处理（额外装饰，比如侧翼、星空）
  if (customizer.overpaint) {
    customizer.overpaint(ctx, pal);
  }

  ctx.restore();
}

// -----------------------------------------------------------------------------
// 每辆坦克的自定义装饰
// -----------------------------------------------------------------------------

const CUSTOM = {
  'TC-01': {
    sidePlateMark(ctx, pal) {
      // 金盾纹样：小圆
      ctx.fillStyle = pal.pattern;
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, Math.PI * 2);
      ctx.fill();
    },
    bodyFrontPattern(ctx, pal) {
      // 两对角金色藤蔓 + 下方一条装饰带
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 2.4;
      // 左侧曲线
      ctx.beginPath();
      ctx.moveTo(-62, 0);
      ctx.bezierCurveTo(-44, -10, -22, -14, -8, -18);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-50, 18);
      ctx.bezierCurveTo(-36, 34, -22, 38, -10, 40);
      ctx.stroke();
      // 右侧对称
      ctx.beginPath();
      ctx.moveTo(62, 0);
      ctx.bezierCurveTo(44, -10, 22, -14, 8, -18);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(50, 18);
      ctx.bezierCurveTo(36, 34, 22, 38, 10, 40);
      ctx.stroke();

      // 下部横条
      ctx.fillStyle = pal.pattern;
      ctx.globalAlpha = 0.45;
      roundRect(ctx, -66, 46, 132, 10, 4);
      ctx.fill();
      ctx.globalAlpha = 1;

      // 菱形装饰点
      ctx.fillStyle = pal.pattern;
      const dots = [-34, 0, 34];
      for (const x of dots) {
        ctx.save();
        ctx.translate(x, 51);
        ctx.rotate(Math.PI / 4);
        roundRect(ctx, -3.2, -3.2, 6.4, 6.4, 1);
        ctx.fill();
        ctx.restore();
      }
    },
    turretPattern(ctx, pal, t) {
      // 炮塔两侧雕花 + 中央盾形纹
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 2.2;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * (t.rx - 8), t.cy - t.ry * 0.1);
        ctx.bezierCurveTo(s * (t.rx - 24), t.cy - t.ry * 0.1, s * (t.rx - 22), t.cy + t.ry * 0.6, s * (t.rx - 8), t.cy + t.ry * 0.55);
        ctx.stroke();
      }
      // 中央盾纹
      ctx.fillStyle = pal.pattern;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      const sx = t.cx, sy = t.cy + 2;
      ctx.moveTo(sx, sy - 12);
      ctx.lineTo(sx + 10, sy - 4);
      ctx.lineTo(sx + 8, sy + 10);
      ctx.lineTo(sx, sy + 16);
      ctx.lineTo(sx - 8, sy + 10);
      ctx.lineTo(sx - 10, sy - 4);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      strokeOutline(ctx, pal.outline, 1);
    },
  },

  'TC-02': {
    sidePlateMark(ctx, pal) {
      // 菱形紫水晶
      ctx.fillStyle = pal.crystal;
      ctx.save();
      ctx.rotate(Math.PI / 4);
      roundRect(ctx, -4.2, -4.2, 8.4, 8.4, 1.2);
      ctx.fill();
      strokeOutline(ctx, pal.outline, 0.8);
      ctx.restore();
    },
    bodyFrontPattern(ctx, pal) {
      // 左右两列水晶嵌饰
      for (const s of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          ctx.save();
          ctx.translate(s * 52, 10 + i * 22);
          ctx.fillStyle = pal.crystal;
          ctx.beginPath();
          ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
          ctx.fill();
          strokeOutline(ctx, pal.outline, 0.8);
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = 0.8;
          ctx.beginPath();
          ctx.arc(-1.2, -1.2, 1.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.restore();
        }
      }
      // 中央 U 型流线嵌边
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-24, -10);
      ctx.quadraticCurveTo(-24, 30, 0, 40);
      ctx.quadraticCurveTo(24, 30, 24, -10);
      ctx.stroke();
    },
    turretPattern(ctx, pal, t) {
      // 炮塔两肩各一块大紫水晶 + 中央菱形
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * (t.rx - 16), t.cy);
        drawCrystal(ctx, 0, -2, 10, pal);
        ctx.restore();
      }
      // 中央小钻
      ctx.save();
      ctx.translate(t.cx, t.cy - t.ry * 0.45);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = pal.crystal;
      roundRect(ctx, -4.5, -4.5, 9, 9, 1.2);
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1);
      ctx.restore();
    },
  },

  'TC-03': {
    sidePlateMark(ctx, pal) {
      // 金藤蔓小方块
      ctx.fillStyle = pal.pattern;
      roundRect(ctx, -4, -2.8, 8, 5.6, 1.2);
      ctx.fill();
    },
    bodyFrontPattern(ctx, pal) {
      // 两根金色藤蔓（左+右），主色调金色
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 2.4;
      // 主茎
      ctx.beginPath();
      ctx.moveTo(-60, -8);
      ctx.bezierCurveTo(-40, 6, -28, 24, -18, 50);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(60, -8);
      ctx.bezierCurveTo(40, 6, 28, 24, 18, 50);
      ctx.stroke();
      // 叶子
      ctx.fillStyle = pal.bodyDark;
      const leaf = (x, y, r) => {
        ctx.beginPath();
        ctx.ellipse(x, y, r * 0.8, r * 1.6, Math.PI / 5, 0, Math.PI * 2);
        ctx.fill();
      };
      leaf(-46, -4, 4);
      leaf(-32, 14, 4.5);
      leaf(-22, 32, 4.2);
      leaf(46, -4, 4);
      leaf(32, 14, 4.5);
      leaf(22, 32, 4.2);
      // 中间横向花纹带
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-62, 30);
      ctx.bezierCurveTo(-30, 20, 30, 42, 62, 30);
      ctx.stroke();
    },
    turretPattern(ctx, pal, t) {
      // 两条藤蔓绕炮塔
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 2.2;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * (t.rx - 8), t.cy);
        ctx.quadraticCurveTo(s * (t.rx - 30), t.cy - t.ry, t.cx, t.cy - t.ry * 0.4);
        ctx.stroke();
      }
      // 金菱形装饰
      ctx.fillStyle = pal.pattern;
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * (t.rx - 14), t.cy + t.ry * 0.2);
        ctx.rotate(Math.PI / 4);
        roundRect(ctx, -3, -3, 6, 6, 1);
        ctx.fill();
        ctx.restore();
      }
    },
  },

  'TC-04': {
    sidePlateMark(ctx, pal) {
      // 猫脸形翼纹：向上弧线
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 1, 4.2, Math.PI, 0);
      ctx.stroke();
    },
    bodyFrontPattern(ctx, pal) {
      // 中央装饰：4 个小圆珠 + 菱形
      ctx.fillStyle = pal.pattern;
      const beads = [-16, -5, 5, 16];
      for (const x of beads) {
        ctx.beginPath();
        ctx.arc(x, 6, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.save();
      ctx.translate(0, 28);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = pal.crystal;
      roundRect(ctx, -5, -5, 10, 10, 1.4);
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1);
      ctx.restore();
      // 侧翼：车身外侧两片翼形
      ctx.fillStyle = pal.body;
      for (const s of [-1, 1]) {
        const bx = s * 70, by = -12;
        ctx.save();
        ctx.translate(bx, by);
        ctx.scale(s, 1);
        ctx.beginPath();
        ctx.moveTo(-2, -10);
        ctx.quadraticCurveTo(14, -16, 18, 2);
        ctx.quadraticCurveTo(12, 18, -2, 14);
        ctx.closePath();
        ctx.fillStyle = pal.bodyLight;
        ctx.fill();
        strokeOutline(ctx, pal.outline, 1.6);
        ctx.restore();
      }
    },
    turretPattern(ctx, pal, t) {
      // 顶部两侧翼形
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * (t.rx - 14), t.cy - t.ry * 0.5);
        ctx.scale(s, 1);
        ctx.beginPath();
        ctx.moveTo(-2, -10);
        ctx.quadraticCurveTo(12, -16, 16, -2);
        ctx.quadraticCurveTo(10, 12, -2, 10);
        ctx.closePath();
        ctx.fillStyle = pal.bodyLight;
        ctx.fill();
        strokeOutline(ctx, pal.outline, 1.4);
        // 翼内小圆
        ctx.fillStyle = pal.crystal;
        ctx.beginPath();
        ctx.arc(6, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      // 炮塔顶底座：粉色环 + 蓝水晶中心小圆（水晶实际在外部 drawCrystal 绘制）
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy - t.ry + 2, 18, 6, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
    overpaint(ctx, pal) {
      // 额外 6 颗粉色圆珠在前后翼附近（作为 TC-04 的特色细节）
      ctx.fillStyle = pal.pattern;
      const beads = [[-22, 2], [22, 2], [-14, 30], [14, 30], [-28, 56], [28, 56]];
      for (const [x, y] of beads) {
        ctx.beginPath();
        ctx.arc(x, y, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  },

  'TC-05': {
    sidePlateMark(ctx, pal) {
      // 紫晶六角星环
      ctx.strokeStyle = pal.crystal;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const x = Math.cos(a) * 4.2, y = Math.sin(a) * 4.2;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    },
    bodyFrontPattern(ctx, pal) {
      // 背景银河渐变
      const neb = ctx.createRadialGradient(0, 24, 4, 0, 24, 100);
      neb.addColorStop(0, 'rgba(225,180,255,0.45)');
      neb.addColorStop(0.4, 'rgba(107,74,201,0.25)');
      neb.addColorStop(1, 'rgba(26,20,64,0)');
      ctx.fillStyle = neb;
      roundRect(ctx, -68, -40, 136, 110, 16);
      ctx.fill();

      // 星座线（两条弧线+星）
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-60, 4);
      ctx.bezierCurveTo(-32, -20, -8, -18, 22, -30);
      ctx.bezierCurveTo(40, -38, 54, -22, 60, -6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-54, 40);
      ctx.bezierCurveTo(-20, 20, 8, 28, 40, 12);
      ctx.stroke();

      // 星点（散点）
      const stars = [
        [-58, -2, 1.8], [-42, -10, 1.4], [-30, 6, 1.2],
        [-14, -18, 2.0], [2, 10, 1.4], [20, -24, 1.8],
        [36, -14, 1.3], [50, -6, 1.6], [56, 4, 1.2],
        [-48, 30, 1.3], [-26, 34, 1.2], [-8, 26, 1.0],
        [16, 26, 1.4], [36, 18, 1.4], [48, 40, 1.2],
        [-42, 52, 1.1], [0, 54, 1.0], [42, 54, 1.2],
      ];
      ctx.fillStyle = '#ffffff';
      for (const [x, y, r] of stars) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // 4 个较大的发光星
      const bigStars = [[-32, -8, 2.6], [24, -26, 3.0], [-18, 32, 2.4], [44, 54, 2.6]];
      for (const [x, y, r] of bigStars) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(x, y, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    turretPattern(ctx, pal, t) {
      // 炮塔星空底色
      const rg = ctx.createRadialGradient(t.cx, t.cy, 6, t.cx, t.cy, t.rx);
      rg.addColorStop(0, 'rgba(225,180,255,0.35)');
      rg.addColorStop(1, 'rgba(26,20,64,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx, t.ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // 两侧小紫水晶
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * (t.rx - 16), t.cy + t.ry * 0.1);
        drawCrystal(ctx, 0, -2, 9, pal);
        ctx.restore();
      }
      // 中央炮塔环紫边
      ctx.strokeStyle = pal.crystalDark;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx * 0.6, t.ry * 0.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
    overpaint(ctx, pal) {
      // 车身上半部左右两侧翼各一个银河星图（额外高光描边）
      ctx.strokeStyle = pal.crystal;
      ctx.lineWidth = 1.4;
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * 70, -20);
        ctx.scale(s, 1);
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.quadraticCurveTo(14, 0, 8, 14);
        ctx.stroke();
        ctx.restore();
      }
    },
  },

  // ========== 敌方：灰橙普通怪 ==========
  'enemy_gray': {
    sidePlateMark(ctx, pal) {
      // 方形警示标：橙底+黑边
      ctx.fillStyle = pal.stripeA;
      roundRect(ctx, -4.6, -4.6, 9.2, 9.2, 1.5);
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1.2);
      // 内部感叹号
      ctx.fillStyle = pal.outline;
      roundRect(ctx, -0.9, -3, 1.8, 4.2, 0.4);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 2.2, 1, 0, Math.PI * 2);
      ctx.fill();
    },
    bodyFrontPattern(ctx, pal) {
      // 两条橙色斜纹（工业警示风）
      ctx.save();
      ctx.beginPath();
      roundRect(ctx, -68, -40, 136, 110, 16);
      ctx.clip();
      const stripeH = 14, gap = 20;
      for (let i = -3; i < 6; i++) {
        ctx.save();
        ctx.translate(0, i * gap);
        ctx.rotate(-Math.PI / 7);
        ctx.fillStyle = (i % 2 === 0) ? pal.stripeA : pal.stripeB;
        ctx.globalAlpha = 0.75;
        roundRect(ctx, -100, -stripeH / 2, 200, stripeH, 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      // 下方铆钉排
      ctx.fillStyle = pal.bodyDark;
      for (let i = -3; i <= 3; i++) {
        ctx.beginPath();
        ctx.arc(i * 20, 42, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    turretPattern(ctx, pal, t) {
      // 炮塔顶两道橙横条+中央铆钉
      ctx.fillStyle = pal.stripeA;
      roundRect(ctx, t.cx - t.rx + 6, t.cy - 4, t.rx * 2 - 12, 5, 1.2);
      ctx.fill();
      ctx.fillStyle = pal.stripeB;
      roundRect(ctx, t.cx - t.rx + 6, t.cy + 6, t.rx * 2 - 12, 4, 1.2);
      ctx.fill();
      // 中央螺栓环
      ctx.strokeStyle = pal.outline;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(t.cx, t.cy - 6, 5, 0, Math.PI * 2);
      ctx.stroke();
    },
    crystal: false, // 普通怪没水晶，用炮口代替
    overpaint(ctx, pal) {
      // 炮管前端加橙色火焰帽（视觉暗示：这是普通攻击炮）
      ctx.save();
      const bx = 0, by = 76;
      const fg = ctx.createRadialGradient(bx, by, 2, bx, by, 12);
      fg.addColorStop(0, pal.crystalLight);
      fg.addColorStop(0.5, pal.crystal);
      fg.addColorStop(1, 'rgba(255,120,50,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(bx, by, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    },
  },

  // ========== 敌方：紫晶星空精英 ==========
  'enemy_purple': {
    sidePlateMark(ctx, pal) {
      // 菱形紫水晶标
      ctx.save();
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = pal.crystal;
      roundRect(ctx, -3.6, -3.6, 7.2, 7.2, 1);
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1.1);
      ctx.restore();
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath();
      ctx.arc(-1.2, -1.2, 0.9, 0, Math.PI * 2);
      ctx.fill();
    },
    bodyFrontPattern(ctx, pal) {
      // 银河星云渐变
      const neb = ctx.createRadialGradient(-6, 20, 4, 0, 24, 100);
      neb.addColorStop(0, 'rgba(210,155,255,0.45)');
      neb.addColorStop(0.35, 'rgba(106,63,191,0.30)');
      neb.addColorStop(1, 'rgba(31,23,69,0)');
      ctx.fillStyle = neb;
      roundRect(ctx, -68, -40, 136, 110, 16);
      ctx.fill();
      // 星座弧线
      ctx.strokeStyle = 'rgba(240,212,255,0.65)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(-60, -10);
      ctx.bezierCurveTo(-30, -30, 0, -14, 30, -26);
      ctx.bezierCurveTo(48, -34, 58, -18, 62, -4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-56, 42);
      ctx.bezierCurveTo(-20, 20, 10, 34, 46, 18);
      ctx.stroke();
      // 星点
      ctx.fillStyle = pal.starColor;
      const stars = [
        [-58, -6, 1.8], [-44, -14, 1.3], [-28, 8, 1.2],
        [-10, -20, 2.0], [6, 12, 1.3], [26, -28, 1.9],
        [40, -16, 1.3], [54, -8, 1.5], [-50, 30, 1.3],
        [-24, 38, 1.2], [-4, 30, 1.0], [18, 28, 1.4],
        [38, 22, 1.3], [50, 44, 1.2], [-40, 56, 1.1],
        [4, 58, 1.0], [46, 58, 1.2],
      ];
      for (const [x, y, r] of stars) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // 大发光星
      const bigStars = [[-28, -10, 2.6], [28, -24, 3.0], [-14, 34, 2.4], [48, 56, 2.6]];
      for (const [x, y, r] of bigStars) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
        g.addColorStop(0, 'rgba(255,242,255,1)');
        g.addColorStop(1, 'rgba(255,242,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(x, y, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    turretPattern(ctx, pal, t) {
      // 星空底
      const rg = ctx.createRadialGradient(t.cx, t.cy, 6, t.cx, t.cy, t.rx);
      rg.addColorStop(0, 'rgba(210,155,255,0.35)');
      rg.addColorStop(1, 'rgba(31,23,69,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx, t.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      // 两侧小紫水晶
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * (t.rx - 16), t.cy + t.ry * 0.1);
        drawCrystal(ctx, 0, -2, 9, pal);
        ctx.restore();
      }
      // 中央紫晶光环
      ctx.strokeStyle = pal.crystal;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx * 0.6, t.ry * 0.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.4;
      ctx.strokeStyle = pal.crystalLight;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx * 0.72, t.ry * 0.6, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    },
    overpaint(ctx, pal) {
      // 侧翼星环
      ctx.strokeStyle = pal.crystal;
      ctx.lineWidth = 1.4;
      for (const s of [-1, 1]) {
        ctx.save();
        ctx.translate(s * 70, -20);
        ctx.scale(s, 1);
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.quadraticCurveTo(14, 0, 8, 14);
        ctx.stroke();
        ctx.restore();
      }
    },
  },

  // ========== 敌方：绿毒腐蚀精英 ==========
  'enemy_green': {
    sidePlateMark(ctx, pal) {
      // 毒液滴标志
      ctx.fillStyle = pal.bubbleA;
      ctx.beginPath();
      ctx.moveTo(0, -4.5);
      ctx.bezierCurveTo(3.5, -1, 3.5, 3.5, 0, 4.5);
      ctx.bezierCurveTo(-3.5, 3.5, -3.5, -1, 0, -4.5);
      ctx.closePath();
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1.1);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath();
      ctx.arc(-1, 0, 0.9, 0, Math.PI * 2);
      ctx.fill();
    },
    bodyFrontPattern(ctx, pal) {
      // 腐蚀脉纹（蜿蜒的绿色细线）
      ctx.save();
      ctx.beginPath();
      roundRect(ctx, -68, -40, 136, 110, 16);
      ctx.clip();
      ctx.strokeStyle = pal.vein;
      ctx.lineWidth = 1.8;
      ctx.globalAlpha = 0.85;
      const veins = [
        [[-60, -30], [-30, -10], [-10, 10], [20, 22], [58, 44]],
        [[-58, 10], [-22, 28], [6, 20], [36, 38], [62, 56]],
        [[-60, 50], [-24, 44], [8, 58], [44, 52]],
      ];
      for (const pts of veins) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length - 1; i++) {
          const xc = (pts[i][0] + pts[i + 1][0]) / 2;
          const yc = (pts[i][1] + pts[i + 1][1]) / 2;
          ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
        }
        ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        ctx.stroke();
      }
      // 酸绿液泡（圆形，半透明）
      const bubbles = [
        [-44, -14, 8], [-18, 6, 10], [14, 30, 7],
        [40, 0, 9], [-6, 52, 6], [32, 54, 7.5], [-48, 40, 6.5],
      ];
      for (const [x, y, r] of bubbles) {
        const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
        g.addColorStop(0, 'rgba(255,255,255,0.7)');
        g.addColorStop(0.3, pal.bubbleA);
        g.addColorStop(1, pal.bubbleB);
        ctx.fillStyle = g;
        ctx.globalAlpha = 0.88;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        strokeOutline(ctx, pal.outline, 1);
      }
      ctx.restore();
      // 底部腐蚀斑（锯齿形不规则块）
      ctx.fillStyle = pal.bodyDark;
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.moveTo(-68, 60);
      for (let i = 0; i <= 12; i++) {
        const x = -68 + (i / 12) * 136;
        const y = 60 + (i % 2 === 0 ? 2 : 8);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(68, 70);
      ctx.lineTo(-68, 70);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    },
    turretPattern(ctx, pal, t) {
      // 毒液滴从炮塔边缘滴下
      ctx.fillStyle = pal.bubbleA;
      for (const s of [-1, 1]) {
        const dx = s * (t.rx - 10);
        const dy = t.cy + t.ry * 0.7;
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.bezierCurveTo(dx + s * 3, dy + 6, dx + s * 2, dy + 12, dx, dy + 14);
        ctx.bezierCurveTo(dx - s * 2, dy + 12, dx - s * 3, dy + 6, dx, dy);
        ctx.closePath();
        ctx.fill();
        strokeOutline(ctx, pal.outline, 0.8);
      }
      // 炮塔顶腐蚀纹环
      ctx.strokeStyle = pal.vein;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx * 0.55, t.ry * 0.45, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
    overpaint(ctx, pal) {
      // 中央毒泡大徽章（额外强调）
      ctx.save();
      ctx.translate(0, -14);
      const r = 10;
      const g = ctx.createRadialGradient(-3, -3, 1, 0, 0, r);
      g.addColorStop(0, 'rgba(255,255,255,0.75)');
      g.addColorStop(0.3, pal.bubbleA);
      g.addColorStop(1, pal.bubbleB);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1.2);
      ctx.restore();
    },
  },

  // ========== 敌方：红黑尖刺 BOSS ==========
  'enemy_red': {
    sidePlateMark(ctx, pal) {
      // 血红骷髅眼：红底黑瞳
      ctx.fillStyle = pal.coreA;
      ctx.beginPath();
      ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1.2);
      ctx.fillStyle = pal.outline;
      ctx.beginPath();
      ctx.arc(0, 0, 2, 0, Math.PI * 2);
      ctx.fill();
      // 四角发光
      const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      for (const [x, y] of corners) {
        ctx.beginPath();
        ctx.arc(x * 1.6, y * 1.6, 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    bodyFrontPattern(ctx, pal) {
      // 黑钢铆钉板：两行铆钉 + 中央血纹
      ctx.save();
      // 暗纹背景（斜纹装甲）
      ctx.beginPath();
      roundRect(ctx, -68, -40, 136, 110, 16);
      ctx.clip();
      ctx.globalAlpha = 0.4;
      for (let i = -4; i < 7; i++) {
        ctx.save();
        ctx.translate(0, i * 22);
        ctx.rotate(-Math.PI / 8);
        ctx.fillStyle = pal.spike;
        roundRect(ctx, -120, -5, 240, 7, 1);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      // 中央血纹（粗曲线）
      ctx.strokeStyle = pal.pattern;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-54, -26);
      ctx.bezierCurveTo(-18, -6, -14, 24, -48, 54);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(54, -26);
      ctx.bezierCurveTo(18, -6, 14, 24, 48, 54);
      ctx.stroke();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = pal.coreB;
      ctx.beginPath();
      ctx.moveTo(-40, 10);
      ctx.bezierCurveTo(-8, 24, 8, 24, 40, 10);
      ctx.stroke();
      // 铆钉（黑钢）
      ctx.fillStyle = pal.spike;
      const rivetRows = [
        { y: -26, xs: [-50, -20, 0, 20, 50] },
        { y: 12, xs: [-46, -16, 16, 46] },
        { y: 50, xs: [-52, -26, 0, 26, 52] },
      ];
      for (const row of rivetRows) {
        for (const x of row.xs) {
          ctx.beginPath();
          ctx.arc(x, row.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = pal.spikeLight;
          ctx.lineWidth = 1;
          ctx.stroke();
          // 内十字
          ctx.strokeStyle = pal.bodyLight;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(x - 1.4, row.y); ctx.lineTo(x + 1.4, row.y);
          ctx.moveTo(x, row.y - 1.4); ctx.lineTo(x, row.y + 1.4);
          ctx.stroke();
        }
      }
      ctx.restore();
    },
    turretPattern(ctx, pal, t) {
      // 炮塔周围6根尖刺（放射状）
      const spikes = 6;
      for (let i = 0; i < spikes; i++) {
        const a = (i / spikes) * Math.PI * 2 - Math.PI / 2;
        const baseR = t.rx * 0.92;
        const tipR = t.rx * 1.55;
        const baseW = 10;
        const bx = t.cx + Math.cos(a) * baseR;
        const by = t.cy + Math.sin(a) * baseR * 0.75;
        const tx = t.cx + Math.cos(a) * tipR;
        const ty = t.cy + Math.sin(a) * tipR * 0.75;
        // 三角形尖刺
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(a);
        ctx.fillStyle = pal.spike;
        ctx.beginPath();
        ctx.moveTo(0, -baseW / 2);
        ctx.lineTo(tipR - baseR + 8, 0);
        ctx.lineTo(0, baseW / 2);
        ctx.closePath();
        ctx.fill();
        strokeOutline(ctx, pal.outline, 1.4);
        // 尖刺高光
        ctx.fillStyle = pal.spikeLight;
        ctx.beginPath();
        ctx.moveTo(0, -baseW / 2 + 1.5);
        ctx.lineTo(tipR - baseR, 0);
        ctx.lineTo(0, -1);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      // 炮塔血红内环
      const rg = ctx.createRadialGradient(t.cx, t.cy, 3, t.cx, t.cy, t.rx * 0.8);
      rg.addColorStop(0, 'rgba(255,50,80,0.55)');
      rg.addColorStop(1, 'rgba(54,9,9,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx * 0.88, t.ry * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.coreA;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(t.cx, t.cy, t.rx * 0.6, t.ry * 0.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
    crystal: false, // 不使用顶水晶，我们改画中央血红核心（在 overpaint 里）
    overpaint(ctx, pal) {
      // 中央巨型血红核心水晶（球心跳动光晕）
      ctx.save();
      ctx.translate(0, -42);
      // 外发光
      const g1 = ctx.createRadialGradient(0, 0, 4, 0, 0, 30);
      g1.addColorStop(0, 'rgba(255,120,140,0.95)');
      g1.addColorStop(0.4, 'rgba(255,30,70,0.55)');
      g1.addColorStop(1, 'rgba(255,40,80,0)');
      ctx.fillStyle = g1;
      ctx.beginPath();
      ctx.arc(0, 0, 30, 0, Math.PI * 2);
      ctx.fill();
      // 核心本体（多边形多面体）
      ctx.beginPath();
      const r = 16;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
        const rr = (i % 2 === 0) ? r : r * 0.78;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, -r, 0, r);
      grad.addColorStop(0, pal.crystalLight);
      grad.addColorStop(0.5, pal.coreA);
      grad.addColorStop(1, pal.crystalDark);
      ctx.fillStyle = grad;
      ctx.fill();
      strokeOutline(ctx, pal.outline, 1.6);
      // 内部刻面高光
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.85);
      ctx.lineTo(r * 0.35, -r * 0.2);
      ctx.lineTo(0, r * 0.25);
      ctx.lineTo(-r * 0.35, -r * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // 车身四角额外尖刺（BOSS 专属 4 大刺）
      const cornerSpikes = [
        [-78, 28, -Math.PI * 0.82], [78, 28, -Math.PI * 0.18],
        [-78, 50, Math.PI * 0.82], [78, 50, Math.PI * 0.18],
      ];
      for (const [x, y, ang] of cornerSpikes) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang);
        ctx.fillStyle = pal.spike;
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(22, 0);
        ctx.lineTo(0, 7);
        ctx.closePath();
        ctx.fill();
        strokeOutline(ctx, pal.outline, 1.4);
        ctx.fillStyle = pal.spikeLight;
        ctx.beginPath();
        ctx.moveTo(0, -5.5); ctx.lineTo(14, 0); ctx.lineTo(0, -1);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    },
  },
};

// -----------------------------------------------------------------------------
// 公开 API
// -----------------------------------------------------------------------------

/**
 * 绘制坦克主视图。坐标以 (cx, cy) 为中心。
 * size 定义外框正方形边长（车身宽高会根据内部 200×200 画布按比例缩放）。
 */
export function drawTankPortrait(ctx, tankId, cx, cy, size, opts = {}) {
  const pal = PALETTES[tankId] || PALETTES['TC-01'];
  const customizer = CUSTOM[tankId] || CUSTOM['TC-01'];

  ctx.save();
  ctx.translate(cx, cy);
  const scale = size / 200;
  ctx.scale(scale, scale);

  // 阴影
  if (opts.shadow !== false) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = pal.outline;
    ctx.beginPath();
    ctx.ellipse(0, 90, 86, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBody(ctx, 0, 0, 200, 200, pal, customizer);
  ctx.restore();
}

/**
 * 头像绘制：裁剪成圆，把坦克缩放到圆内绘制。
 */
export function drawTankAvatar(ctx, tankId, cx, cy, radius) {
  const pal = PALETTES[tankId] || PALETTES['TC-01'];
  ctx.save();
  // 圆裁剪
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  // 底：径向渐变
  const g = ctx.createRadialGradient(cx, cy - radius * 0.2, radius * 0.1, cx, cy, radius);
  g.addColorStop(0, pal.bodyLight);
  g.addColorStop(0.65, pal.body);
  g.addColorStop(1, pal.bodyDark);
  ctx.fillStyle = g;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  // 坦克（略缩小以完整显示）
  drawTankPortrait(ctx, tankId, cx, cy + radius * 0.06, radius * 1.78, { shadow: false });
  ctx.restore();
  // 圆外描边（不被裁剪）
  ctx.save();
  ctx.lineWidth = Math.max(2, radius * 0.08);
  ctx.strokeStyle = pal.outline;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// 敌方坦克公开 API
// ============================================================================

/**
 * 获取敌方调色板。
 * enemyId 取值: 'enemy_gray' | 'enemy_purple' | 'enemy_green' | 'enemy_red'
 */
export function getEnemyPalette(enemyId) {
  return PALETTES[enemyId] || PALETTES['enemy_gray'];
}

/**
 * 绘制敌方坦克主视图（俯视正面）。与 drawTankPortrait 类似，
 * 但使用敌方 CUSTOM/PALETTES，且 BOSS 尺寸可以通过 scale 放大。
 */
export function drawEnemyPortrait(ctx, enemyId, cx, cy, size, opts = {}) {
  const pal = PALETTES[enemyId] || PALETTES['enemy_gray'];
  const customizer = CUSTOM[enemyId] || CUSTOM['enemy_gray'];

  ctx.save();
  ctx.translate(cx, cy);
  const scale = size / 200;
  ctx.scale(scale, scale);

  // 阴影
  if (opts.shadow !== false) {
    ctx.save();
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = pal.outline;
    ctx.beginPath();
    ctx.ellipse(0, 92, 88, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBody(ctx, 0, 0, 200, 200, pal, customizer);
  ctx.restore();
}

/**
 * 敌方头像绘制：
 *   - 普通怪/精英：圆形裁剪（和玩家头像一致）
 *   - BOSS：八角形裁剪 + 金色发光外框
 * opts:
 *   type: 'normal' | 'elite' | 'boss'  (默认 normal)
 *   frame: 外框颜色覆盖（BOSS 默认金色）
 *   glow: 是否启用发光（BOSS 默认 true）
 */
export function drawEnemyAvatar(ctx, enemyId, cx, cy, radius, opts = {}) {
  const pal = PALETTES[enemyId] || PALETTES['enemy_gray'];
  const type = opts.type || 'normal';
  const isBoss = type === 'boss';
  const isElite = type === 'elite';

  ctx.save();

  // === 形状裁剪：BOSS 八角、其他圆形 ===
  ctx.beginPath();
  if (isBoss) {
    const r = radius * 1.02;
    const pts = 8;
    for (let i = 0; i < pts; i++) {
      const a = (i / pts) * Math.PI * 2 - Math.PI / 2;
      const rr = (i % 2 === 0) ? r : r * 0.88;
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  } else {
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  }
  ctx.clip();

  // === 底：径向渐变（敌方背景色略暗） ===
  const g = ctx.createRadialGradient(cx, cy - radius * 0.2, radius * 0.1, cx, cy, radius);
  if (isBoss) {
    g.addColorStop(0, pal.bodyLight);
    g.addColorStop(0.55, pal.body);
    g.addColorStop(1, pal.bodyDark);
  } else if (isElite) {
    g.addColorStop(0, pal.bodyLight);
    g.addColorStop(0.65, pal.body);
    g.addColorStop(1, pal.bodyDark);
  } else {
    g.addColorStop(0, pal.bodyLight);
    g.addColorStop(0.65, pal.body);
    g.addColorStop(1, pal.bodyDark);
  }
  ctx.fillStyle = g;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

  // 敌方坦克略向下（炮塔在上方能显示多一点）
  const tankSize = isBoss ? radius * 1.86 : radius * 1.78;
  drawEnemyPortrait(ctx, enemyId, cx, cy + radius * 0.08, tankSize, { shadow: false });
  ctx.restore();

  // === 外描边 / 精英紫框 / BOSS 金框 + 发光 ===
  ctx.save();
  if (isBoss) {
    // BOSS 外发光
    if (opts.glow !== false) {
      ctx.save();
      const glowR = radius * 1.25;
      const glowGrad = ctx.createRadialGradient(cx, cy, radius * 0.9, cx, cy, glowR);
      glowGrad.addColorStop(0, 'rgba(255,215,100,0.75)');
      glowGrad.addColorStop(0.5, 'rgba(255,180,50,0.35)');
      glowGrad.addColorStop(1, 'rgba(255,180,50,0)');
      ctx.fillStyle = glowGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // 八角金框（两层：外粗内细）
    const pts = 8;
    for (const [rMul, lw, col] of [
      [1.08, 4.5, opts.frame || '#ffc83d'],
      [1.02, 2, '#fff4b8'],
    ]) {
      ctx.lineWidth = lw;
      ctx.strokeStyle = col;
      ctx.beginPath();
      for (let i = 0; i < pts; i++) {
        const a = (i / pts) * Math.PI * 2 - Math.PI / 2;
        const rr = (i % 2 === 0) ? radius * rMul : radius * rMul * 0.88;
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
  } else if (isElite) {
    // 精英：紫蓝渐变描边（两层）
    ctx.lineWidth = Math.max(2.5, radius * 0.1);
    ctx.strokeStyle = opts.frame || '#b388ff';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, radius * 0.035);
    ctx.strokeStyle = '#e6d4ff';
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.97, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // 普通怪：黑色描边
    ctx.lineWidth = Math.max(2, radius * 0.08);
    ctx.strokeStyle = opts.frame || pal.outline;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

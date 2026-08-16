# 《星骸战纪：位面征途》 — 本地运行说明

## 一、项目特性（零依赖）

本项目是 **纯前端原生 HTML5 + ES Module + Canvas 2D** 游戏：

- ❌ **不需要** npm / yarn / pnpm
- ❌ **不需要** Webpack / Vite / Rollup
- ❌ **不需要** 任何第三方依赖包
- ✅ 唯一要求：已安装 **Python 3.8+**（用于起一个本地静态 HTTP 服务器）

> 为什么需要 HTTP 服务器？
> - 游戏通过 `<script type="module">` + `import` 加载模块、通过 `fetch()` 读取
>   `config.json` 与 `data/*.json` 数据。浏览器安全策略禁止这些操作在
>   `file://` 协议（直接双击 index.html）下执行，必须走 `http://`。

---

## 二、启动方式（任选其一）

### 🟢 方式 1：双击 `启动.bat`（最省心，**推荐**）

1. 在文件管理器中找到项目目录
2. **双击 `启动.bat`**
3. 会自动：检测 Python → 校验文件 → 启动 HTTP 服务 → 打开浏览器访问
   `http://localhost:8080/`
4. 想停止时：关闭弹出的标题为 **"星骸战纪 HTTP Server"** 的命令行窗口。

### 🟡 方式 2：PowerShell 运行 `启动.ps1`

```powershell
cd "D:\Program Files\肉鸽飞机大战"
.\启动.ps1
```

- 功能与 `.bat` 一致，额外提供 Ctrl+C 优雅退出、占用端口自动清理、彩色输出。
- 如遇"脚本禁用"报错：右键脚本 → 属性 → 解除锁定；或执行
  `Set-ExecutionPolicy -Scope Process RemoteSigned -Force` 后再跑。

### 🔴 方式 3：纯手动（开发者）

在项目根目录开一个终端，输入：

```bat
:: Windows 命令行
cd /d "D:\Program Files\肉鸽飞机大战"
python -m http.server 8080
```

```powershell
# PowerShell
cd "D:\Program Files\肉鸽飞机大战"
python -m http.server 8080
```

保持窗口开着，然后浏览器打开：

> **http://localhost:8080/**

---

## 三、环境自检清单

运行前确认（不满足会被脚本自动拦住并给出提示）：

| 项目 | 要求 | 验证命令 |
|------|------|----------|
| Python 版本 | ≥ 3.8 | `python --version` 或 `py -3 --version` |
| 项目结构 | 文件完整（见下表） | 脚本会自动校验 |
| 防火墙 | 放行 Python 的本地回环（通常默认允许） | 如 127.0.0.1 打不开，临时关防火墙试试 |

**关键文件结构（缺一不可）：**

```
肉鸽飞机大战/
├── index.html                      入口页
├── config.json                     全局配置（§11）
├── data/
│   ├── tanks.json                  5 辆坦克数据
│   ├── enemies.json                敌人/Boss 数据
│   ├── buffs.json                  增益商店 48 个 buff
│   └── stages.json                 3 个位面 × 8 关 = 24 关
├── src/
│   ├── main.js                     状态机入口
│   ├── core/                       核心逻辑（10 个模块）
│   ├── states/                     10 个界面状态
│   ├── render/BattleRenderer.js    战斗画面渲染
│   ├── utils/                      工具库（UI Kit / 星空 / 函数）
│   └── styles/main-menu.css        主菜单 & 暗黑模式样式
├── 启动.ps1 / 启动.bat             启动脚本 ← 双击这个
└── 设计文档.md / 测试用例.md
```

---

## 四、常见问题

### Q1：报错 "未检测到 Python"
→ 去 [Python 官网](https://www.python.org/downloads/) 下载 3.10+ 安装，**安装时勾选 "Add Python to PATH"**。装完重开终端再试。

### Q2：双击 `.bat` 一闪而过
→ 开 cmd 窗口后把 `启动.bat` 拖进去回车，可看到报错信息。通常是 Python 未装或端口被占。

### Q3：`localhost:8080` 打不开但显示"服务器已启动"
→ 可能是端口被其他程序占用。编辑脚本顶部的 `PORT=8080` 为 `8000`、`5173`、`3000`
   等空闲端口，重新运行。或浏览器访问 `http://127.0.0.1:8080/` 替代 `localhost`。

### Q4：打开页面空白 / F12 报 net::ERR_ABORTED 404
→ 打开浏览器 **F12 → Console / Network**，看哪个文件缺失 404。一般是 `data/*.json`
   或 `src/*.js` 未完整拷贝。对照上面文件清单补齐。

### Q5：F12 Console 报 "Failed to fetch"
→ 没通过 HTTP 访问（直接双击了 index.html）。请按本文 **第二节** 方式启动后访问
   `http://localhost:8080/`。

### Q6：存档数据在哪？
→ 保存在浏览器 `localStorage` 中（键名前缀 `xhzt_`）。换浏览器 / 清缓存会丢失。
   若需重置：**F12 → Application → Local Storage → 清掉 `xhzt_*` 项**。

---

## 五、推荐配置（浏览器）

- 推荐浏览器：**Chrome 110+ / Edge 110+ / Firefox 110+**（任意一种）
- 开启硬件加速：`设置 → 系统 → 使用硬件加速（推荐）`
- 移动端可用：iPad / Android Pad 横屏访问同一局域网 IP 的 8080 端口

---

**祝游戏愉快！—— 星骸战纪：位面征途 v7.1.0**

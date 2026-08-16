# 启动.ps1 — 《星骸战纪：位面征途》本地启动脚本
# -----------------------------------------------------------------------------
# 运行方式：
#   方案 A（推荐）：在 PowerShell 中进入项目目录，执行： .\启动.ps1
#   方案 B：右键脚本 → 使用 PowerShell 运行
#   方案 C（手动）：打开终端到项目目录，执行： python -m http.server 8080
#                  然后浏览器访问 http://localhost:8080/
#
# 说明：
#   - 本项目为纯原生 ES Module + Canvas 前端项目，无打包工具、无依赖包。
#   - 但 ES Module 与 fetch() 均要求 HTTP 协议，不能直接双击 index.html。
#   - 所以使用 Python 自带的 http.server 在本地提供静态文件服务。
# -----------------------------------------------------------------------------

$ErrorActionPreference = 'Stop'

# 进入项目根目录（脚本所在目录）
Set-Location -LiteralPath $PSScriptRoot

$PORT = 8080
$URL  = "http://localhost:${PORT}/"

# --- 1. 探测 Python 解释器 -------------------------------------------------
$python = $null
foreach ($cmd in @('python', 'py -3', 'py', 'F:\Python\python.exe')) {
    try {
        $out = & { Invoke-Expression "$cmd --version" } 2>&1
        if ($LASTEXITCODE -eq 0 -or $out -match '^Python ') {
            $python = $cmd
            Write-Host "[1/3] 找到 Python： $out" -ForegroundColor Green
            break
        }
    } catch {}
}
if (-not $python) {
    Write-Error "[错误] 未检测到 Python。请先安装 Python 3.8+：https://www.python.org/downloads/"
    Write-Host "提示：安装后在命令行输入 python --version 验证是否可用。" -ForegroundColor Yellow
    exit 1
}

# --- 2. 验证项目关键文件 ---------------------------------------------------
$required = @('index.html', 'config.json', 'src\main.js',
              'data\tanks.json', 'data\enemies.json', 'data\buffs.json', 'data\stages.json')
$missing = @()
foreach ($f in $required) {
    if (-not (Test-Path -LiteralPath $f)) { $missing += $f }
}
if ($missing.Count -gt 0) {
    Write-Error "[错误] 缺少以下关键文件： $($missing -join ', ')"
    exit 2
}
Write-Host "[2/3] 关键文件校验通过" -ForegroundColor Green

# --- 3. 启动 HTTP Server 并打开浏览器 -------------------------------------
# 尝试解除端口占用（可选，仅当被占用时提示）
try {
    $conn = Get-NetTCPConnection -LocalPort $PORT -ErrorAction SilentlyContinue
    if ($conn) {
        $pids = $conn | Select-Object -ExpandProperty OwningProcess -Unique
        Write-Warning "端口 $PORT 已被进程 $($pids -join ',') 占用。正在尝试关闭……"
        foreach ($pid_ in $pids) {
            try { Stop-Process -Id $pid_ -Force -ErrorAction Stop }
            catch { Write-Warning "无法关闭 PID=$pid_，你可以手动关闭或换端口。" }
        }
        Start-Sleep -Seconds 1
    }
} catch {
    # 某些 Windows 版本无 Get-NetTCPConnection，忽略
}

Write-Host "[3/3] 正在启动本地 HTTP 服务器： $URL" -ForegroundColor Cyan
Write-Host "服务器运行中，按 Ctrl+C 停止。" -ForegroundColor Gray

# 启动服务器（后台运行）
$serverJob = Start-Job -Name "RogueTankServer" -ScriptBlock {
    param($workDir, $pythonCmd, $port)
    Set-Location $workDir
    & { Invoke-Expression "$pythonCmd -m http.server $port" }
    # 上面在子进程中运行会阻塞，所以 job 会一直存活
} -ArgumentList $PWD.Path, $python, $PORT

Start-Sleep -Seconds 2

# 检查 job 是否还在（如果几秒内就退出，说明报错了）
if ((Get-Job -Id $serverJob.Id).State -ne 'Running') {
    $err = Receive-Job -Id $serverJob.Id -ErrorAction SilentlyContinue
    Remove-Job -Id $serverJob.Id -Force
    Write-Error "服务器启动失败：$err"
    exit 3
}

# 打开浏览器
try {
    Start-Process $URL
    Write-Host "已尝试在默认浏览器打开 $URL" -ForegroundColor Green
} catch {
    Write-Host "请手动访问： $URL" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "==============================" -ForegroundColor DarkCyan
Write-Host " 《星骸战纪：位面征途》运行中" -ForegroundColor Cyan
Write-Host " URL  : $URL"
Write-Host " 按 Ctrl+C 退出本脚本（会自动关闭服务器）" -ForegroundColor Gray
Write-Host "==============================" -ForegroundColor DarkCyan

# 阻塞等待用户 Ctrl+C
try {
    while ((Get-Job -Id $serverJob.Id -ErrorAction SilentlyContinue).State -eq 'Running') {
        Receive-Job -Id $serverJob.Id -Keep -ErrorAction SilentlyContinue | Out-Host
        Start-Sleep -Seconds 1
    }
} finally {
    Write-Host "`n正在关闭服务器..." -ForegroundColor Gray
    Stop-Job -Id $serverJob.Id -ErrorAction SilentlyContinue
    Remove-Job -Id $serverJob.Id -Force -ErrorAction SilentlyContinue
    # 保险：杀掉监听该端口的子进程（若有）
    try {
        $orphan = Get-NetTCPConnection -LocalPort $PORT -ErrorAction SilentlyContinue |
                    Select-Object -ExpandProperty OwningProcess -Unique
        if ($orphan) { Stop-Process -Id $orphan -Force -ErrorAction SilentlyContinue }
    } catch {}
    Write-Host "已退出，感谢游玩！" -ForegroundColor Green
}

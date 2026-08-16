@echo off
REM 启动.bat — 《星骸战纪：位面征途》本地启动脚本（双击即可运行）
REM 如需调整端口，修改下方 PORT 变量。
REM ---------------------------------------------------------------------------

setlocal
set "PORT=8080"
set "URL=http://localhost:%PORT%/"
cd /d "%~dp0"

echo.
echo ========================================
echo   《星骸战纪：位面征途》本地启动
echo ========================================
echo.

REM --- 1. 找 Python ---
where py >nul 2>nul
if %ERRORLEVEL%==0 (
    set "PY=py -3"
    goto found
)
where python >nul 2>nul
if %ERRORLEVEL%==0 (
    set "PY=python"
    goto found
)
if exist "F:\Python\python.exe" (
    set "PY=F:\Python\python.exe"
    goto found
)

echo [错误] 未检测到 Python 3！请先安装 Python 3.8+：
echo        https://www.python.org/downloads/
echo        安装时请勾选 "Add Python to PATH"。
echo.
pause
exit /b 1

:found
echo [1/3] 检测 Python：%PY%
%PY% --version

REM --- 2. 文件检查 ---
echo [2/3] 校验关键文件...
set "OK=1"
for %%f in (index.html game.html config.json src\main.js data\tanks.json data\enemies.json data\buffs.json data\stages.json) do (
    if not exist "%%f" (
        echo       缺少：%%f
        set "OK=0"
    )
)
if "%OK%"=="0" (
    echo [错误] 关键文件缺失，请恢复项目完整结构。
    pause
    exit /b 2
)
echo       文件完整。

REM --- 3. 启动服务器 + 浏览器 ---
echo [3/3] 正在启动 HTTP 服务，访问地址： %URL%
echo.
echo   提示：关闭本窗口即可停止服务器。
echo.

REM 先清理可能占用端口的旧进程（友好提示）
netstat -ano | findstr ":%PORT% " | findstr LISTENING >nul 2>nul
if %ERRORLEVEL%==0 (
    echo ! 端口 %PORT% 可能被占用，尝试释放。若仍无法启动请编辑脚本改端口。
    for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":%PORT% " ^| findstr LISTENING') do (
        taskkill /F /PID %%p >nul 2>nul
    )
    timeout /t 1 /nobreak >nul
)

REM 用 start 独立窗口开服务器，方便日志查看
start "星骸战纪 HTTP Server (关闭即停止服务)" %PY% -m http.server %PORT%

REM 等 2 秒给服务器启动时间
timeout /t 2 /nobreak >nul

REM 打开浏览器
start "" "%URL%"

echo.
echo 游戏运行中：%URL%
echo 如需停止，关闭标题为 "星骸战纪 HTTP Server" 的命令行窗口即可。
echo.
pause

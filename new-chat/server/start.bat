@echo off
REM ─────────────────────────────────────────────────
REM  栖息地 · Windows 本地开发启动脚本
REM  用法：在本目录下双击，或在终端执行 start.bat
REM
REM  注意：本脚本仅用于本地开发。
REM  正式部署到阿里云请使用 deploy.sh（Linux）。
REM ─────────────────────────────────────────────────

REM 切到脚本所在目录，避免双击运行时工作目录不确定
cd /d "%~dp0"

REM 首次运行：从模板生成 .env
if not exist ".env" (
    echo [!] 未找到 .env，正在从 .env.example 生成...
    copy /Y ".env.example" ".env" >nul
    echo [!] 已生成 .env。开发环境可直接用，生产环境务必改 TOKEN_SECRET。
)

REM 首次运行：安装依赖
if not exist "node_modules" (
    echo [*] 首次运行，正在安装依赖...
    call npm install
    if errorlevel 1 (
        echo [x] 依赖安装失败，请确认已安装 Node.js 18+
        pause
        exit /b 1
    )
)

echo.
echo ========================================
echo   栖息地 · 中转服务（本地开发）
echo ========================================
echo   端口     : 3101（改 .env 里的 PORT）
echo   本机访问 : http://localhost:3101
echo   局域网   : https://本机IP:3101
echo              （必须启用 TLS，否则手机端加密不可用；
echo                首次运行本脚本前先执行 npm run gen:cert）
echo   停止服务 : 按 Ctrl+C
echo ========================================
echo.

node server.js
pause

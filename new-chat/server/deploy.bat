@echo off
REM 栖息地 · Windows 部署脚本
REM 用法：右键以管理员身份运行 deploy.bat

set SERVER_DIR=C:\habitat-relay
set NODE_VERSION=18.20.0
set NODE_URL=https://nodejs.org/dist/v%NODE_VERSION%/node-v%NODE_VERSION%-x64.msi

echo ========================================
echo   栖息地 · Windows 部署脚本
echo ========================================

:: 1. 检查 Node.js
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [1/5] 安装 Node.js...
    powershell -Command "Invoke-WebRequest -Uri '%NODE_URL%' -OutFile '%TEMP%\node.msi'; Start-Process msiexec -ArgumentList '/i %TEMP%\node.msi /quiet' -Wait"
    echo Node.js 安装完成
) else (
    echo [1/5] Node.js 已安装 (%NODE_VERSION%)
)

:: 2. 下载代码
echo [2/5] 准备代码目录...
if not exist "%SERVER_DIR%" mkdir "%SERVER_DIR%"
if not exist "%SERVER_DIR%\server" (
    echo 请将 server 目录放到 %SERVER_DIR%\ 下
    echo 或手动下载代码包到 %SERVER_DIR%\
)

:: 3. 安装依赖
echo [3/5] 安装依赖...
cd /d "%SERVER_DIR%\server"
call npm install

:: 4. 配置环境变量
echo [4/5] 检查配置...
if not exist ".env" (
    echo 未找到 .env 文件，请复制 .env.example 为 .env 并修改
    copy ".env.example" ".env"
    echo 请编辑 .env 文件，修改 PUBLIC_URL 和 TOKEN_SECRET！
    pause
)

:: 5. 启动服务
echo [5/5] 启动服务...
echo ========================================
echo   服务已启动！
echo   访问地址: http://你的公网IP:3000
echo ========================================
echo 按 Ctrl+C 停止服务
echo.
node server.js

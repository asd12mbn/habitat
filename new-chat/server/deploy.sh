#!/bin/bash
# 栖息地 · 部署脚本
# 用法：bash deploy.sh

set -e

SERVER_DIR="/opt/habitat-relay"
echo "=== 栖息地 · 部署脚本 ==="

# 1. 安装 Node.js
if ! command -v node &> /dev/null; then
    echo "[1/5] 安装 Node.js..."
    curl -sL https://rpm.nodesource.com/setup_18.x | bash -
    yum install -y nodejs
else
    echo "[1/5] Node.js 已安装 ($(node -v))"
fi

# 2. 创建目录
echo "[2/5] 创建目录..."
mkdir -p "$SERVER_DIR"
mkdir -p "$SERVER_DIR/logs"

# 3. 上传代码（通过 scp 或 git）
echo "[3/5] 复制代码到 $SERVER_DIR..."
if [ -d "new-chat/server" ]; then
    cp -r new-chat/server/* "$SERVER_DIR/"
else
    echo "请将代码放到 $SERVER_DIR 目录下"
fi

# 4. 安装依赖
echo "[4/5] 安装依赖..."
cd "$SERVER_DIR"
npm install

# 5. 配置环境变量
echo "[5/5] 配置环境..."
if [ ! -f .env ]; then
    cp .env.example .env
    echo "请编辑 .env 文件，修改 PUBLIC_URL 和 TOKEN_SECRET！"
fi

# 6. 启动服务
echo "=== 启动服务 ==="
if command -v pm2 &> /dev/null; then
    npm install -g pm2
    pm2 start ecosystem.config.js --env production
    pm2 save
    pm2 startup
    echo "服务已通过 pm2 启动"
else
    echo "pm2 未安装，使用 node 直接启动..."
    nohup node server.js > logs/out.log 2>&1 &
    echo "PID: $!"
fi

echo ""
echo "部署完成！"
echo "访问地址：http://$(curl -s ifconfig.me):3000"
echo "查看日志：pm2 logs 或 tail -f logs/out.log"

#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 阿里云 ECS 一键部署脚本
#
# 用法（在服务器上，于项目 server/ 目录内执行）：
#   sudo bash deploy.sh
#
# 脚本是幂等的：重复执行只会更新代码与重启服务，不会重复装软件。
# ─────────────────────────────────────────────────────────────

set -euo pipefail

APP_NAME="habitat-relay"

# 实际部署目录。
# 本项目的线上服务器用**宝塔的 Node 项目管理器**托管，目录是
#   /www/node/chat/habitat
# 而不是脚本最初写的 /opt/habitat-relay —— 照原样跑会往 /opt 里塞一份新代码，
# 线上跑的却还是旧文件，症状就是「明明部署了却不生效」。
# 换机器时用环境变量覆盖：APP_DIR=/your/path sudo -E bash deploy.sh
APP_DIR="${APP_DIR:-/www/node/chat/habitat}"

NODE_MAJOR=20

info()  { echo -e "\033[32m[✓]\033[0m $*"; }
warn()  { echo -e "\033[33m[!]\033[0m $*"; }
fail()  { echo -e "\033[31m[✗]\033[0m $*" >&2; exit 1; }

# ── 0. 前置检查 ──────────────────────────────────────────────
[[ $EUID -eq 0 ]] || fail "请用 root 或 sudo 运行本脚本"

# 禁止「在目标目录里跑自己」。
# 第 2 步是「先 rm -rf 目标文件，再从**当前目录** cp 过去」——
# 如果 cwd 恰好就是 APP_DIR，那就是先删掉源文件、再去复制一个已经不存在的文件，
# server.js 会被直接删没，而且因为 set -e 会立刻中断，连回滚的机会都没有。
# 这个脚本必须在一个**独立的代码副本目录**里运行。
if [[ -d "$APP_DIR" && "$(realpath .)" == "$(realpath "$APP_DIR")" ]]; then
    fail "当前目录就是 APP_DIR（$APP_DIR）。
         在目标目录里运行会把源文件删掉。
         请把代码放到另一个目录（例如 /root/habitat-src）再运行。"
fi

# 判断发行版包管理器（阿里云 ECS 常见 Alibaba Cloud Linux / CentOS / Ubuntu）
if command -v apt-get >/dev/null 2>&1; then
    PKG="apt"
elif command -v dnf >/dev/null 2>&1; then
    PKG="dnf"
elif command -v yum >/dev/null 2>&1; then
    PKG="yum"
else
    fail "未识别的包管理器，请手动安装 Node.js ${NODE_MAJOR}+"
fi

echo "════════════════════════════════════════════"
echo "  栖息地 · 中转服务部署"
echo "  目标目录 : $APP_DIR"
echo "  包管理器 : $PKG"
echo "════════════════════════════════════════════"

# ── 1. 安装 Node.js ──────────────────────────────────────────
if command -v node >/dev/null 2>&1 && [[ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -ge $NODE_MAJOR ]]; then
    info "Node.js 已满足要求（$(node -v)）"
else
    info "安装 Node.js ${NODE_MAJOR} ..."
    if [[ "$PKG" == "apt" ]]; then
        curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
        apt-get install -y nodejs
    else
        curl -fsSL "https://rpm.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
        $PKG install -y nodejs
    fi
    info "Node.js 安装完成（$(node -v)）"
fi

# ── 2. 同步代码 ──────────────────────────────────────────────
info "同步代码到 $APP_DIR ..."
mkdir -p "$APP_DIR/logs" "$APP_DIR/data"

# 保留服务器上的 .env 与数据库，只覆盖代码与前端资源
for item in server.js package.json package-lock.json public src; do
    if [[ -e "./$item" ]]; then
        rm -rf "${APP_DIR:?}/$item"
        cp -r "./$item" "$APP_DIR/"
    else
        warn "缺少 ./$item，已跳过"
    fi
done

# ── 3. 生产依赖 ──────────────────────────────────────────────
info "安装生产依赖（含编译 better-sqlite3，可能需要几分钟）..."
cd "$APP_DIR"
# better-sqlite3 是从源码编译的原生模块，先确保有编译工具链
if [[ "$PKG" == "apt" ]]; then
    apt-get install -y python3 make g++ >/dev/null 2>&1 || warn "编译工具链安装失败，若后续报错请手动安装 build-essential"
else
    $PKG install -y python3 make gcc-c++ >/dev/null 2>&1 || warn "编译工具链安装失败，若后续报错请手动安装 gcc-c++"
fi
npm ci --omit=dev 2>/dev/null || npm install --omit=dev
info "依赖安装完成"

# ── 4. 环境变量 ──────────────────────────────────────────────
if [[ ! -f "$APP_DIR/.env" ]]; then
    info "生成 .env 并写入随机 TOKEN_SECRET ..."
    SECRET="$(node -e 'console.log(require("crypto").randomBytes(48).toString("base64url"))')"
    cat > "$APP_DIR/.env" <<EOF
NODE_ENV=production
HOST=0.0.0.0
PORT=3101
TRUST_PROXY=1
# 留空则由请求 Host 自动推导；仅在用了 CDN 或端口映射时手动填写
PUBLIC_URL=
TOKEN_SECRET=$SECRET
# WebRTC：跨运营商通话建议补一个 TURN，格式见 .env.example
ICE_SERVERS=stun:stun.l.google.com:19302
EOF
    chmod 600 "$APP_DIR/.env"
    info "已生成 $APP_DIR/.env（内含随机密钥）"
else
    warn ".env 已存在，未改动。请自行确认 TOKEN_SECRET 足够强且 PUBLIC_URL 正确"
fi

# ── 5. pm2 ──────────────────────────────────────────────────
if ! command -v pm2 >/dev/null 2>&1; then
    info "安装 pm2 ..."
    npm install -g pm2
fi

info "启动 / 重载服务 ..."

# 判断 3101 是否已被**别的**托管方式占着 —— 宝塔的 Node 项目管理器就是这种。
# 如果不管三七二十一 pm2 start，就会变成两个进程抢同一个端口，
# 症状是「一会儿能连一会儿连不上」，比服务彻底挂掉还难查。
# （用 grep -q 直接吃退出码，避免 `set -e` 在「没匹配到」时把脚本带崩。）
port_in_use() { ss -ltn 2>/dev/null | grep -q ":${1}[[:space:]]"; }

if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
    pm2 reload ecosystem.config.js --env production --update-env
    pm2 save
elif port_in_use "${PORT:-3101}"; then
    warn "端口 ${PORT:-3101} 已被占用，但 pm2 里没有 $APP_NAME"
    warn "  → 说明服务由别的方式托管（宝塔 Node 项目管理器属于这种）"
    warn "  → 已跳过 pm2 启动，避免两个进程抢同一端口"
    warn "  → 请到面板点「重启」，新代码才会生效"
else
    pm2 start ecosystem.config.js --env production
    pm2 save
    pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || warn "开机自启配置失败，可手动执行 pm2 startup"
fi

# ── 6. 冒烟验证 ──────────────────────────────────────────────
sleep 2
if curl -fsS "http://127.0.0.1:3101/healthz" >/dev/null 2>&1; then
    info "健康检查通过"
else
    fail "健康检查失败，请查看：pm2 logs $APP_NAME"
fi

PUBLIC_IP="$(curl -fsS --max-time 5 http://100.100.100.200/latest/meta-data/eipv4 2>/dev/null \
    || curl -fsS --max-time 5 ifconfig.me 2>/dev/null \
    || echo '<你的公网IP>')"

cat <<EOF

════════════════════════════════════════════
  部署完成
════════════════════════════════════════════
  直连试运行 : http://$PUBLIC_IP:3101
  查看日志   : pm2 logs $APP_NAME   /   宝塔面板 → Node 项目 → 日志
  重启服务   : pm2 restart $APP_NAME   /   宝塔面板 → Node 项目 → 重启
  配置目录   : $APP_DIR/.env
  数据文件   : $APP_DIR/data/habitat.db

  下一步（强烈建议）：
    1. 阿里云控制台 → 安全组 → 放行 80 / 443
    2. 域名解析到 $PUBLIC_IP
    3. 安装 nginx 并套用 nginx.conf.example（必须带 WebSocket 升级头）
    4. 用 certbot 申请证书，否则浏览器会拦截麦克风 / 摄像头
    5. 套上 nginx 后，把安全组里的 3101 端口关掉

  ⚠ 跨运营商通话若只有 STUN 可能连不通，请按 .env.example 配置 TURN。
════════════════════════════════════════════
EOF

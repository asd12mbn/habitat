#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 阿里云 ECS 一键部署（**在服务器上执行**）
#
#   cd /root/habitat-deploy          # 解压出来的部署包目录
#   sudo bash scripts/deploy.sh              # 用 pm2（默认）
#   sudo bash scripts/deploy.sh --systemd    # 用 systemd
#
# 幂等：重复执行只更新代码并重启服务，不会重复装软件，
# 也不会覆盖服务器上的 .env 与 data/。
#
# 本包按「后端 / 前端 / 数据库 / 配置 / 脚本」分区，脚本负责把它们
# 装配成应用需要的布局：
#     backend/*   →  $APP_DIR/
#     frontend/*  →  $APP_DIR/public/
#     database/*  →  $APP_DIR/database/
#     config/*    →  $APP_DIR/
# 之所以要装配而不是原样放：server.js 用 __dirname/public 定位前端，
# 而语音识别（src/stt.js）也从这个 public/models 读模型，
# 所以前端必须落在应用目录里面。
# ─────────────────────────────────────────────────────────────

set -euo pipefail

APP_NAME="habitat-relay"
# 部署位置。可用环境变量改（例如挂载了数据盘、或想和别的服务分开放）：
#   APP_DIR=/data/habitat-relay sudo bash scripts/deploy.sh
APP_DIR="${APP_DIR:-/opt/habitat-relay}"
NODE_MAJOR=20
PORT=3101                       # 必须与 .env、config/nginx.conf 一致
USE_SYSTEMD=0
for arg in "$@"; do
    case "$arg" in
        --systemd) USE_SYSTEMD=1 ;;
        -h|--help) sed -n '2,20p' "${BASH_SOURCE[0]}"; exit 0 ;;
        *) echo "未知参数：$arg（可用：--systemd）" >&2; exit 2 ;;
    esac
done

info()  { echo -e "\033[32m[✓]\033[0m $*"; }
warn()  { echo -e "\033[33m[!]\033[0m $*"; }
fail()  { echo -e "\033[31m[✗]\033[0m $*" >&2; exit 1; }

# ── 0. 前置检查 ──────────────────────────────────────────────
[[ $EUID -eq 0 ]] || fail "请用 root 或 sudo 运行本脚本"

PKG_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
for d in backend frontend config scripts; do
    [[ -d "$PKG_ROOT/$d" ]] || fail "部署包不完整：缺少 $PKG_ROOT/$d（请重新解压 tar.gz）"
done
[[ -f "$PKG_ROOT/backend/server.js" ]] || fail "部署包不完整：缺少 backend/server.js"

if command -v apt-get >/dev/null 2>&1; then PKG="apt"
elif command -v dnf >/dev/null 2>&1; then PKG="dnf"
elif command -v yum >/dev/null 2>&1; then PKG="yum"
else fail "未识别的包管理器，请手动安装 Node.js ${NODE_MAJOR}+"; fi

echo "════════════════════════════════════════════"
echo "  栖息地 · 中转服务部署"
echo "  部署包   : $PKG_ROOT"
echo "  目标目录 : $APP_DIR"
echo "  包管理器 : $PKG"
echo "  进程管理 : $([[ $USE_SYSTEMD == 1 ]] && echo systemd || echo pm2)"
echo "  监听端口 : $PORT"
echo "════════════════════════════════════════════"

# ── 1. Node.js ───────────────────────────────────────────────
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

# ── 2. 装配代码 ──────────────────────────────────────────────
# 只覆盖代码与静态资源；.env / data / logs / node_modules 一律保留，
# 否则重跑一次脚本就把线上账号和密钥清空了。
info "装配代码到 $APP_DIR ..."
mkdir -p "$APP_DIR/logs" "$APP_DIR/data"

for item in server.js src package.json package-lock.json .npmrc pull-models.js; do
    if [[ -e "$PKG_ROOT/backend/$item" ]]; then
        rm -rf "${APP_DIR:?}/$item"
        cp -r "$PKG_ROOT/backend/$item" "$APP_DIR/"
    fi
done

# 前端：整目录替换（public 里都是可再生资源，不存在需要保留的东西）
rm -rf "${APP_DIR:?}/public"
mkdir -p "$APP_DIR/public"
cp -r "$PKG_ROOT/frontend/." "$APP_DIR/public/"

# 数据库脚本
mkdir -p "$APP_DIR/database"
cp -r "$PKG_ROOT/database/." "$APP_DIR/database/"

# 服务器配置
cp "$PKG_ROOT/config/ecosystem.config.js" "$APP_DIR/ecosystem.config.js"
cp "$PKG_ROOT/config/nginx.conf" "$APP_DIR/nginx.conf"
[[ -f "$PKG_ROOT/config/habitat-relay.service" ]] && cp "$PKG_ROOT/config/habitat-relay.service" "$APP_DIR/"

# 运维脚本（备份/恢复/健康检查要在服务器上直接可用）
mkdir -p "$APP_DIR/scripts"
cp -r "$PKG_ROOT/scripts/." "$APP_DIR/scripts/"
chmod +x "$APP_DIR/scripts/"*.sh 2>/dev/null || true

info "代码装配完成"

# ── 3. 生产依赖 ──────────────────────────────────────────────
info "安装生产依赖（better-sqlite3 / onnxruntime-node 要编译，可能几分钟）..."
cd "$APP_DIR"

# 原生模块从源码编译，先确保工具链在。
# ⚠️ 绝不要从本地（尤其 Windows）上传 node_modules ——
#    .node 二进制是平台相关的，拿过来只会报「invalid ELF header」之类。
if [[ "$PKG" == "apt" ]]; then
    apt-get install -y python3 make g++ >/dev/null 2>&1 || warn "工具链安装失败，若报错请手动装 build-essential"
else
    $PKG install -y python3 make gcc-c++ >/dev/null 2>&1 || warn "工具链安装失败，若报错请手动装 gcc-c++"
fi

npm ci --omit=dev 2>/dev/null || npm install --omit=dev
info "依赖安装完成"

# ── 4. 环境变量 ──────────────────────────────────────────────
if [[ ! -f "$APP_DIR/.env" ]]; then
    info "生成 .env（含随机 TOKEN_SECRET）..."
    SECRET="$(node -e 'console.log(require("crypto").randomBytes(48).toString("base64url"))')"
    cat > "$APP_DIR/.env" <<EOF
# 由 deploy.sh 生成于 $(date -Iseconds 2>/dev/null || date)
# 详细说明见 .env.example
NODE_ENV=production
HOST=0.0.0.0
PORT=$PORT
TRUST_PROXY=1
PUBLIC_URL=
TOKEN_SECRET=$SECRET
ALLOW_REGISTER=true
ICE_SERVERS=stun:stun.l.google.com:19302
TURN_URLS=
TURN_USERNAME=
TURN_CREDENTIAL=
EOF
    chmod 600 "$APP_DIR/.env"
    info "已生成 $APP_DIR/.env（权限 600）"
else
    warn ".env 已存在，未改动。请确认 TOKEN_SECRET 够强、PORT=$PORT"
fi

# 语音模型缺失时给出明确指引（--no-models 打的包会走这里）
if [[ ! -d "$APP_DIR/public/models/whisper-base" ]]; then
    warn "缺少语音模型 public/models/whisper-base —— 语音转文字会不可用。"
    warn "补装：cd $APP_DIR && npm run models:pull"
fi

# ── 5. 启动服务 ──────────────────────────────────────────────
if [[ $USE_SYSTEMD == 1 ]]; then
    # 先确认没在用 pm2 跑着，否则抢端口
    if command -v pm2 >/dev/null 2>&1 && pm2 describe "$APP_NAME" >/dev/null 2>&1; then
        warn "检测到 pm2 正在运行同名服务，先停掉以免抢端口"
        pm2 delete "$APP_NAME" >/dev/null 2>&1 || true
    fi
    info "安装 systemd 单元 ..."
    cp "$PKG_ROOT/config/habitat-relay.service" /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable "$APP_NAME" >/dev/null 2>&1 || warn "开机自启设置失败，可手动 systemctl enable $APP_NAME"
    systemctl restart "$APP_NAME"
    LOGHINT="journalctl -u $APP_NAME -f"
else
    if command -v pm2 >/dev/null 2>&1; then :; else
        info "安装 pm2 ..."
        npm install -g pm2
    fi
    info "启动 / 重载服务 ..."
    if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
        pm2 reload ecosystem.config.js --env production --update-env
    else
        pm2 start ecosystem.config.js --env production
    fi
    pm2 save
    pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || warn "开机自启配置失败，可手动执行 pm2 startup"
    LOGHINT="pm2 logs $APP_NAME"
fi

# ── 6. 冒烟验证 ──────────────────────────────────────────────
# /healthz 是纯文本探针；用 127.0.0.1 直连应用，绕开 nginx（此时还没配）
info "等待服务起来 ..."
OK=0
for _ in $(seq 1 15); do
    if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then OK=1; break; fi
    sleep 1
done

if [[ $OK == 1 ]]; then
    info "健康检查通过（127.0.0.1:$PORT）"
    # 顺带把接口信息打出来，便于确认连的是本应用而不是别的服务
    curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null | head -c 300 || true
    echo ""
else
    fail "健康检查失败（127.0.0.1:$PORT 无响应）。查看日志：$LOGHINT"
fi

PUBLIC_IP="$(curl -fsS --max-time 5 http://100.100.100.200/latest/meta-data/eipv4 2>/dev/null \
    || curl -fsS --max-time 5 ifconfig.me 2>/dev/null \
    || echo '<你的公网IP>')"

cat <<EOF

════════════════════════════════════════════
  部署完成
════════════════════════════════════════════
  直连试运行 : http://$PUBLIC_IP:$PORT
  查看日志   : $LOGHINT
  重启服务   : $([[ $USE_SYSTEMD == 1 ]] && echo "systemctl restart $APP_NAME" || echo "pm2 restart $APP_NAME")
  配置目录   : $APP_DIR/.env
  数据文件   : $APP_DIR/data/habitat.db
  备份数据库 : bash $APP_DIR/scripts/backup-db.sh

  下一步（强烈建议）：
    1. 阿里云控制台 → 安全组 → 放行 80 / 443
    2. 域名解析到 $PUBLIC_IP
    3. 安装 nginx，套用 $APP_DIR/nginx.conf（记得替换 CHANGE_ME_DOMAIN）
    4. 用 certbot 申请证书
    5. 套上 nginx 后，把安全组里的 $PORT 端口关掉

  ⚠️ 跨运营商通话若只有 STUN 可能连不通（接通了但没声音没画面），
     请按 .env.example 配置 TURN。配错不会报错，务必对照文档检查。

  ⚠️ 前端必须走 https 才能用加密（crypto.subtle 只在安全上下文存在）。
     在 nginx + 证书配好之前，别急着把地址发给别人。
════════════════════════════════════════════
EOF

#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 部署包自测（**真的把它跑起来**）
#
#   bash scripts/verify-package.sh              # 需先跑过 pack.sh
#   DIST=/path/to/habitat-deploy bash scripts/verify-package.sh
#
# 做的是：按 deploy.sh 的映射把包装配成应用布局 → 建库 → 以生产模式启动
# → 探活（/healthz、/api/health、首页、静态资源、/relay）→ 跑运维脚本
# → 停掉清理。
#
# ── 为什么需要它 ──
#
# verify-deploy-consistency.js 检查的是「各部分有没有自相矛盾」——
# 文件在不在、端口一不一致、语法对不对。它全是**静态**的。
# 而「backend/ 放根、frontend/ 放 public/」这个映射是动态主张：
# 只有真跑起来才知道成不成立。
#
# 事实证明了这一点：静态检查 38 项全绿的时候，这套流程第一次跑就抓到
# healthcheck.sh 探的是 3000 而不是实际端口 —— 因为 .env 是在 server.js 里
# 加载的，脚本直接 require src/config 读不到，退回了代码默认值。
# 服务明明是好的，检查却永远报「探针无响应」。
#
# 用 3201 端口和一个临时目录，不碰正在开发的服务（3101）。
# ─────────────────────────────────────────────────────────────
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_DIST="$(cd "$SCRIPT_DIR/.." && pwd)/dist/habitat-deploy"
DIST="${DIST:-$DEFAULT_DIST}"
WORK="${WORK:-${TMPDIR:-/tmp}/habitat-package-test}"
PORT="${PORT:-3201}"
APP="$WORK/app"

# 在 Git Bash 里 pwd 给出的是 /c/Users/... 这种 MSYS 路径 —— bash 认得，
# 但 node 是原生 Windows 程序，会把它当成相对路径解析成 C:\当前目录\c\Users\...
# 凡是**要递给 node 的路径**都得先转成 Windows 风格。
# 在 Linux 上 cygpath 不存在，native() 原样返回，不影响服务器端使用。
native() {
    if command -v cygpath >/dev/null 2>&1; then
        cygpath -w "$1" 2>/dev/null || printf '%s' "$1"
    else
        printf '%s' "$1"
    fi
}

PASS=0; FAIL=0
ok()   { echo "  ✓ $*"; PASS=$((PASS+1)); }
bad()  { echo "  ✗ $*"; FAIL=$((FAIL+1)); }
step() { echo ""; echo "▶ $*"; }

[[ -d "$DIST" ]] || { echo "找不到部署包：$DIST"; echo "先跑：bash scripts/pack.sh"; exit 2; }

echo "════════════════════════════════════════════"
echo "  部署包自测（端口 $PORT）"
echo "  包目录：$DIST"
echo "════════════════════════════════════════════"

rm -rf "$WORK" 2>/dev/null
mkdir -p "$APP"

# ── 1. 按 deploy.sh 的映射装配 ──────────────────────────────
step "1. 装配（复刻 deploy.sh 的映射）"

for item in server.js src package.json package-lock.json .npmrc pull-models.js; do
    [[ -e "$DIST/backend/$item" ]] && cp -r "$DIST/backend/$item" "$APP/"
done
mkdir -p "$APP/public" "$APP/database" "$APP/scripts"
cp -r "$DIST/frontend/." "$APP/public/"
cp -r "$DIST/database/." "$APP/database/"
cp -r "$DIST/scripts/." "$APP/scripts/"
cp "$DIST/config/ecosystem.config.js" "$APP/"

[[ -f "$APP/server.js" ]] && ok "server.js 在应用根目录" || bad "server.js 不在根目录"
[[ -f "$APP/public/index.html" ]] && ok "index.html 在 public/" || bad "index.html 不在 public/"
[[ -f "$APP/src/store.js" ]] && ok "src/ 已就位" || bad "src/ 缺失"
[[ -f "$APP/database/init.js" ]] && ok "database/init.js 已就位" || bad "database/init.js 缺失"
if [[ -f "$APP/public/models/whisper-base/onnx/encoder_model_quantized.onnx" ]]; then
    ok "语音模型在 public/models（stt.js 按此路径读）"
else
    bad "语音模型缺失 —— 语音转文字会不可用（--no-models 打的包属预期，需在服务器上 models:pull）"
fi

# ── 依赖 ────────────────────────────────────────────────────
# 服务器上 deploy.sh 会 npm install；本地自测时借用开发目录那份，
# 免得为了跑一次检查去编译一遍原生模块。
NODE_PATH_EXTRA=""
if [[ ! -d "$APP/node_modules" ]]; then
    FALLBACK="${HABITAT_NODE_MODULES:-$(cd "$SCRIPT_DIR/../.." 2>/dev/null && pwd)/server/node_modules}"
    if [[ -d "$FALLBACK" ]]; then
        NODE_PATH_EXTRA="$(native "$FALLBACK")"
        echo "  · 未安装 node_modules，借用开发目录的依赖：$FALLBACK"
    else
        bad "找不到可用的 node_modules（服务器上请先 npm install --omit=dev）"
    fi
fi
export NODE_PATH="$NODE_PATH_EXTRA"

# ── 2. 写 .env（生产模式） ──────────────────────────────────
step "2. 写 .env（NODE_ENV=production，随机密钥）"

SECRET="$(node -e 'console.log(require("crypto").randomBytes(48).toString("base64url"))')"
# DB_PATH 会被 node 读去做 fs.mkdirSync / new Database(...)，必须是它认得的路径
cat > "$APP/.env" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=$PORT
TRUST_PROXY=1
PUBLIC_URL=
TOKEN_SECRET=$SECRET
DB_PATH=$(native "$APP")/data/habitat.db
ALLOW_REGISTER=true
ICE_SERVERS=stun:stun.l.google.com:19302
EOF
ok ".env 已生成（PORT=$PORT）"

# ── 3. 建库 ────────────────────────────────────────────────
step "3. 建库（database/init.js）"

INIT_OUT="$(cd "$APP" && node database/init.js --user e2euser --pass 'e2epass12345' 2>&1)"
if echo "$INIT_OUT" | grep -q '表结构就绪'; then ok "建表成功"; else bad "建表失败"; echo "$INIT_OUT" | sed 's/^/      /'; fi
if echo "$INIT_OUT" | grep -q '已创建账号'; then ok "建账号成功"; else bad "建账号失败"; fi
[[ -f "$APP/data/habitat.db" ]] && ok "数据库文件已生成" || bad "数据库文件不存在"

# ── 4. 启动服务 ────────────────────────────────────────────
step "4. 启动服务"

( cd "$APP" && exec node server.js > "$WORK/server.log" 2>&1 ) &
SRV_PID=$!

READY=0
for _ in $(seq 1 25); do
    curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && { READY=1; break; }
    sleep 1
done
if [[ $READY == 1 ]]; then ok "服务已起来（http://127.0.0.1:$PORT）"; else bad "服务没起来"; sed 's/^/      /' "$WORK/server.log" | tail -15; fi

# ── 5. 探活 ────────────────────────────────────────────────
step "5. 接口与静态资源"

HZ="$(curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:$PORT/healthz" 2>/dev/null || echo "")"
[[ "$HZ" == "ok" ]] && ok "/healthz 返回 ok" || bad "/healthz 返回「$HZ」"

HEALTH="$(curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:$PORT/api/health" 2>/dev/null || echo "")"
if echo "$HEALTH" | grep -q '"status":"ok"'; then
    USERS="$(node -e 'try{process.stdout.write(String(JSON.parse(process.argv[1]).users))}catch{process.stdout.write("?")}' "$HEALTH" 2>/dev/null)"
    ENVX="$(node -e 'try{process.stdout.write(String(JSON.parse(process.argv[1]).env))}catch{process.stdout.write("?")}' "$HEALTH" 2>/dev/null)"
    ok "/api/health 正常（users=$USERS，env=$ENVX）"
    [[ "$ENVX" == "production" ]] && ok "确实跑在生产模式" || bad "env 应为 production，实际 $ENVX"
    [[ "$USERS" == "1" ]] && ok "库里正是刚建的那 1 个账号" || bad "users 应为 1，实际 $USERS"
else
    bad "/api/health 不是合法 JSON：$HEALTH"
fi

IDX_CODE="$(curl -s --noproxy '*' -o "$WORK/index.html" -w '%{http_code}' --max-time 5 "http://127.0.0.1:$PORT/" 2>/dev/null)"
if [[ "$IDX_CODE" == "200" ]] && grep -qi '<html' "$WORK/index.html" 2>/dev/null; then
    ok "首页返回 200 且是 HTML"
else
    bad "首页异常（HTTP $IDX_CODE）"
fi

for asset in app.js styles.css; do
    CODE="$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$PORT/$asset" 2>/dev/null)"
    [[ "$CODE" == "200" ]] && ok "$asset 可访问（200）" || bad "$asset 返回 $CODE"
done

# WebSocket 端点：没带票据应被拒，但绝不能是 404 —— 那说明 /relay 没挂上
WS_CODE="$(curl -s --noproxy '*' -o /dev/null -w '%{http_code}' --max-time 5 \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    "http://127.0.0.1:$PORT/relay" 2>/dev/null)"
if [[ "$WS_CODE" != "404" && "$WS_CODE" != "000" ]]; then
    ok "/relay 端点存在（HTTP $WS_CODE，非 404）"
else
    bad "/relay 返回 $WS_CODE —— WebSocket 端点没挂上"
fi

# ── 6. 运维脚本 ────────────────────────────────────────────
step "6. 运维脚本"

HC="$(cd "$APP" && APP_DIR="$APP" bash scripts/healthcheck.sh 2>&1)"
if echo "$HC" | grep -q '全部正常'; then
    ok "healthcheck.sh 报「全部正常」"
else
    bad "healthcheck.sh 未通过（注意：它必须能读到 .env 的端口，不能退回默认 3000）"
    echo "$HC" | sed 's/^/      /'
fi

# healthcheck 报的端口/库路径，必须和服务自己报的一致 —— 这是「接线」层面的核对
HZ_PORT="$(cd "$APP" && node scripts/config-query.js HTTP_PORT 2>/dev/null || echo "")"
if [[ "$HZ_PORT" == "$PORT" ]]; then
    ok "config-query.js 读到的端口与服务一致（$HZ_PORT）"
else
    bad "config-query.js 读到 $HZ_PORT，实际服务在 $PORT —— 脚本读不到 .env"
fi

BK_OUT="$(cd "$APP" && APP_DIR="$APP" BACKUP_DIR="$WORK/backup" KEEP_DAYS=0 bash scripts/backup-db.sh 2>&1)"
BK_FILE="$(ls "$WORK/backup"/habitat-*.db 2>/dev/null | head -1)"
if [[ -n "$BK_FILE" ]]; then
    ok "backup-db.sh 产出备份（$(du -h "$BK_FILE" | cut -f1)）"
    BOK="$(node -e '
      const D = require("better-sqlite3");
      try {
        const db = new D(process.argv[1], { readonly: true });
        process.stdout.write(String(db.prepare("SELECT COUNT(*) c FROM users").get().c));
      } catch (e) { process.stdout.write("ERR:" + e.message); }
    ' "$BK_FILE" 2>&1)"
    [[ "$BOK" == "1" ]] && ok "备份可打开且含 1 个账号（不是空壳）" || bad "备份有问题：$BOK"
else
    bad "backup-db.sh 没产出备份"
    echo "$BK_OUT" | sed 's/^/      /'
fi

# ── 7. 收尾 ────────────────────────────────────────────────
step "7. 收尾"

kill "$SRV_PID" 2>/dev/null || true
sleep 2
# Windows 上 Git Bash 的 kill 走 TerminateProcess，进程可能还在；用 taskkill 兜底
taskkill /PID "$SRV_PID" /F >/dev/null 2>&1 || true
sleep 1
if curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then
    bad "服务仍在 $PORT 上监听（未清理干净）"
else
    ok "测试服务已停止"
fi

echo ""
echo "════════════════════════════════════════════"
echo "  结果：通过 $PASS 项，失败 $FAIL 项"
echo "  临时目录：$WORK"
echo "════════════════════════════════════════════"
exit $((FAIL > 0 ? 1 : 0))

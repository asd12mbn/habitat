#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 打包（**在本地执行**，不是服务器上）
#
#   bash deploy/scripts/pack.sh                # 含语音模型（约 80MB，开箱即用）
#   bash deploy/scripts/pack.sh --no-models    # 不含模型（约 3MB，服务器上再拉）
#
# 产物：deploy/dist/habitat-deploy.tar.gz
# 上传：scp deploy/dist/habitat-deploy.tar.gz root@<公网IP>:/root/
#
# ★ 为什么是「装配」而不是「把文件复制一份放进来」：
#   代码只有一个真相来源（../server）。如果这里再放一份 server.js，
#   两份迟早会漂移，而漂移的表现是「本地改了、服务器上没生效」——
#   这个项目已经因为类似的原因踩过坑。所以本脚本在**打包这一刻**
#   才把 ../server 的内容拉进来，仓库里不留副本。
# ─────────────────────────────────────────────────────────────

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY="$(cd "$HERE/.." && pwd)"
CHAT="$(cd "$DEPLOY/.." && pwd)"
SERVER="$CHAT/server"
OUT="$DEPLOY/dist/habitat-deploy"
TARBALL="$DEPLOY/dist/habitat-deploy.tar.gz"

WITH_MODELS=1
for arg in "$@"; do
    case "$arg" in
        --no-models) WITH_MODELS=0 ;;
        -h|--help) sed -n '2,20p' "${BASH_SOURCE[0]}"; exit 0 ;;
        *) echo "未知参数：$arg（可用：--no-models）" >&2; exit 2 ;;
    esac
done

info() { echo -e "\033[32m[✓]\033[0m $*"; }
step() { echo -e "\n\033[36m▶\033[0m $*"; }
fail() { echo -e "\033[31m[✗]\033[0m $*" >&2; exit 1; }

[[ -f "$SERVER/server.js" ]] || fail "找不到 $SERVER/server.js —— 请在 new-chat/ 仓库内运行本脚本"
command -v node >/dev/null 2>&1 || fail "需要 node（用于裁剪 package.json）"

echo "════════════════════════════════════════════"
echo "  栖息地 · 部署包装配"
echo "  源目录 : $SERVER"
echo "  产物   : $OUT"
echo "  语音模型 : $([[ $WITH_MODELS == 1 ]] && echo 含 || echo 不含)"
echo "════════════════════════════════════════════"

rm -rf "$OUT" "$TARBALL"
mkdir -p "$OUT"/{backend,frontend,database,config,scripts}

# ── 1. 后端 ────────────────────────────────────────────────
step "后端 → backend/"
# 只挑运行时真正需要的。刻意**不**带 verify-*.js / test-*.js / *.log /
# .env / data/ / certs/ / node_modules —— 前三个是开发期的东西，
# .env 含密钥，data 是本地测试库，node_modules 是 Windows 编译的原生模块
# （better-sqlite3 / onnxruntime-node 是 .node 二进制，Linux 上跑不了，
#   必须在服务器上重新编译）。
for f in server.js package.json package-lock.json .npmrc pull-models.js; do
    [[ -e "$SERVER/$f" ]] && cp "$SERVER/$f" "$OUT/backend/" || echo "  跳过（不存在）：$f"
done
cp -r "$SERVER/src" "$OUT/backend/src"
rm -rf "$OUT/backend/src/__pycache__" 2>/dev/null || true
info "backend/ ← server.js + src/ + 依赖清单"

# ── 2. 前端 ────────────────────────────────────────────────
step "前端 → frontend/"
# public/ 的**内容**（不是目录本身）映射到部署后的 public/
cp -r "$SERVER/public/." "$OUT/frontend/"
if [[ $WITH_MODELS == 0 ]]; then
    rm -rf "$OUT/frontend/models"
    info "frontend/ ← 静态资源（已剔除 models/，服务器上用 npm run models:pull 补）"
else
    info "frontend/ ← 静态资源 + 语音模型"
fi

# ── 3. 数据库 ──────────────────────────────────────────────
step "数据库 → database/"
cp "$DEPLOY/database/schema.sql" "$DEPLOY/database/init.js" "$DEPLOY/database/README.md" "$OUT/database/"
info "database/ ← schema.sql + init.js"

# ── 4. 服务器配置 ──────────────────────────────────────────
step "配置 → config/"
cp "$DEPLOY/config/nginx.conf" "$DEPLOY/config/ecosystem.config.js" "$DEPLOY/config/habitat-relay.service" "$OUT/config/"
info "config/ ← nginx.conf + ecosystem.config.js + habitat-relay.service"

# ── 5. 运维脚本 ────────────────────────────────────────────
step "脚本 → scripts/"
for s in deploy.sh backup-db.sh restore-db.sh healthcheck.sh config-query.js; do
    cp "$DEPLOY/scripts/$s" "$OUT/scripts/$s"
    [[ "$s" == *.sh ]] && chmod +x "$OUT/scripts/$s"
done
info "scripts/ ← deploy.sh + backup-db.sh + restore-db.sh + healthcheck.sh + config-query.js"

# ── 6. 顶层文档与模板 ──────────────────────────────────────
cp "$DEPLOY/README.md" "$OUT/README.md"
cp "$DEPLOY/.env.example" "$OUT/.env.example"
info "顶层 ← README.md + .env.example"

# ── 7. 裁剪 package.json ───────────────────────────────────
step "裁剪 package.json（去掉开发期脚本与 devDependencies）"
# package.json 里那 20 多个 test:* 脚本指向的 verify-*.js 不在本包里，
# 留着会让人 `npm test` 报「找不到文件」，误以为包是坏的。
#
# ⚠️ 切到目标目录、只传**相对文件名**。
#    node 是原生 Windows 程序，不认 MSYS 的 /c/Users/... 路径 ——
#    直接把 $OUT 递过去，它会解析成 C:\c\Users\... 然后报 ENOENT。
KEPT_SCRIPTS="$(
    cd "$OUT/backend" && node -e '
const fs = require("fs");
const p = JSON.parse(fs.readFileSync("package.json", "utf8"));
const KEEP = ["start", "models:pull", "pm2:start", "pm2:stop", "pm2:restart", "pm2:logs", "pm2:status"];
p.scripts = Object.fromEntries(KEEP.filter((k) => p.scripts[k]).map((k) => [k, p.scripts[k]]));
delete p.devDependencies;
fs.writeFileSync("package.json", JSON.stringify(p, null, 2) + "\n");
process.stdout.write(Object.keys(p.scripts).join(", "));
'
)"
info "package.json ← 保留运行时脚本：$KEPT_SCRIPTS"

# ── 8. 打 tar.gz ───────────────────────────────────────────
step "打包"
tar -czf "$TARBALL" -C "$DEPLOY/dist" habitat-deploy

# ── 9. 汇报 ────────────────────────────────────────────────
SIZE="$(du -sh "$TARBALL" | cut -f1)"
echo ""
echo "════════════════════════════════════════════"
echo "  完成"
echo "════════════════════════════════════════════"
echo "  产物 : $TARBALL  ($SIZE)"
echo ""
echo "  目录构成："
( cd "$OUT" && find . -maxdepth 2 -not -path '*/models/*' -not -name 'models' | sort | sed 's|^\./|    |' | head -40 )
echo ""
echo "  下一步："
echo "    scp \"$TARBALL\" root@<你的公网IP>:/root/"
echo "    ssh root@<你的公网IP>"
echo "    tar xzf /root/habitat-deploy.tar.gz -C /root && cd /root/habitat-deploy"
echo "    sudo bash scripts/deploy.sh"
echo "════════════════════════════════════════════"

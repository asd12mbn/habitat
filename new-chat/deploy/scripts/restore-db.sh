#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 数据库恢复
#
#   bash scripts/restore-db.sh /root/habitat-backup/habitat-2026-09-19_0300.db
#
# 会先停服务、把**当前**库另存一份（万一你选错了备份还能退回），
# 再换上去，然后重启并做健康检查。
#
# ⚠️ 恢复会覆盖线上账号数据。脚本会要求你输入 yes 确认。
# ─────────────────────────────────────────────────────────────

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/habitat-relay}"
APP_NAME="habitat-relay"

info() { echo -e "\033[32m[✓]\033[0m $*"; }
warn() { echo -e "\033[33m[!]\033[0m $*"; }
fail() { echo -e "\033[31m[✗]\033[0m $*" >&2; exit 1; }

SRC="${1:-}"
[[ -n "$SRC" ]] || fail "用法：bash scripts/restore-db.sh <备份文件路径>"
[[ -f "$SRC" ]] || fail "找不到备份文件：$SRC"
[[ -d "$APP_DIR" ]] || fail "找不到应用目录 $APP_DIR"

cd "$APP_DIR"

# 目标库路径从应用配置里读，别想当然
# 走 config-query.js 才能读到 .env 里的 DB_PATH ——
# 直接 require src/config 会退回默认的 data/habitat.db，
# 而线上很可能指向数据盘（/data/habitat/…），那样恢复的就是错的库。
DB_PATH="$(node scripts/config-query.js DB_PATH)"
echo "════════════════════════════════════════════"
echo "  恢复数据库"
echo "  来源 : $SRC"
echo "  目标 : $DB_PATH"
echo "════════════════════════════════════════════"
echo ""
warn "这会覆盖目标库里的全部账号与会话数据。"
read -r -p "确认继续？输入 yes 回车：" REPLY
[[ "$REPLY" == "yes" ]] || { echo "已取消。"; exit 0; }

# ── 1. 停服务 ──
if systemctl is-active --quiet "$APP_NAME" 2>/dev/null; then
    MODE=systemd
    info "停止服务（systemd）..."
    systemctl stop "$APP_NAME"
elif command -v pm2 >/dev/null 2>&1 && pm2 describe "$APP_NAME" >/dev/null 2>&1; then
    MODE=pm2
    info "停止服务（pm2）..."
    pm2 stop "$APP_NAME" >/dev/null
else
    MODE=none
    warn "没检测到运行中的服务，跳过停止步骤"
fi

# ── 2. 保底：把当前库挪开 ──
if [[ -f "$DB_PATH" ]]; then
    SAFE="$DB_PATH.before-restore-$(date +%F_%H%M%S)"
    mv "$DB_PATH" "$SAFE"
    info "当前库已另存：$SAFE"
fi

# WAL / SHM 必须一起清掉，否则会和恢复的库对不上，SQLite 可能直接报损坏
rm -f "$DB_PATH-wal" "$DB_PATH-shm"

# ── 3. 换上备份 ──
cp "$SRC" "$DB_PATH"
chmod 600 "$DB_PATH"
info "已恢复：$DB_PATH"

# ── 4. 起服务 ──
case "$MODE" in
    systemd) systemctl start "$APP_NAME" ;;
    pm2)     pm2 start "$APP_NAME" >/dev/null ;;
    none)    warn "服务未运行，请手动启动" ;;
esac

# ── 5. 验证 ──
info "等待服务起来 ..."
PORT="$(node scripts/config-query.js HTTP_PORT)"
OK=0
for _ in $(seq 1 15); do
    if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then OK=1; break; fi
    sleep 1
done

if [[ $OK == 1 ]]; then
    info "服务已恢复（127.0.0.1:$PORT）"
    curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null | head -c 300 || true
    echo ""
else
    fail "服务没起来。检查日志；若数据库损坏，可用上面那份 .before-restore-* 退回。"
fi

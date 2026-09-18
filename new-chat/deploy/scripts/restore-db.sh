#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 数据库恢复
#
#   bash scripts/restore-db.sh /root/habitat-backup/habitat-2026-09-19_0300.db
#
# 会先停服务、把**当前**库另存一份（万一你选错了备份还能退回），
# 再换上去，然后重启并核对恢复是否真的生效。
#
# ⚠️ 恢复会覆盖线上账号数据。脚本会要求你输入 yes 确认。
#
# ⚠️ 这个脚本**拒绝在服务还活着的时候换库**。原因见下面「停服务」那段 ——
#    在 Linux 上「换库」会看起来成功，实际线上用的还是旧库。
#    如果你确定已手工停掉服务、但脚本检测不出来，用 FORCE=1 跳过检查。
# ─────────────────────────────────────────────────────────────

set -uo pipefail

APP_DIR="${APP_DIR:-/opt/habitat-relay}"
APP_NAME="habitat-relay"

info() { echo -e "\033[32m[✓]\033[0m $*"; }
warn() { echo -e "\033[33m[!]\033[0m $*"; }
fail() { echo -e "\033[31m[✗]\033[0m $*" >&2; exit 1; }

SRC="${1:-}"
[[ -n "$SRC" ]] || fail "用法：bash scripts/restore-db.sh <备份文件路径>"
[[ -f "$SRC" ]] || fail "找不到备份文件：$SRC"
[[ -d "$APP_DIR" ]] || fail "找不到应用目录 $APP_DIR"

cd "$APP_DIR" || fail "进不去 $APP_DIR"

# 路径与端口都从应用配置读，别想当然。
# 必须走 config-query.js —— 直接 require src/config 读不到 .env，
# 会退回默认的 data/habitat.db，而线上很可能指向数据盘。
DB_PATH="$(node scripts/config-query.js DB_PATH)"
PORT="$(node scripts/config-query.js HTTP_PORT)"
[[ -n "$DB_PATH" ]] || fail "问不出 DB_PATH"

echo "════════════════════════════════════════════"
echo "  恢复数据库"
echo "  来源 : $SRC"
echo "  目标 : $DB_PATH"
echo "  端口 : $PORT"
echo "════════════════════════════════════════════"
echo ""
warn "这会覆盖目标库里的全部账号与会话数据。"
read -r -p "确认继续？输入 yes 回车：" REPLY
[[ "$REPLY" == "yes" ]] || { echo "已取消。"; exit 0; }

# ── 1. 停服务 ────────────────────────────────────────────────
#
# ★ 这一步**必须真的停掉**，否则后面全是假象。
#
#   SQLite 下在服务活着时换库是这样的：Linux 允许 rename 一个被打开的
#   文件，所以 `mv` 会**成功** —— 但运行中的进程仍持有旧 inode，继续往
#   已被移走的那个文件里写。紧接着 `rm -f` 掉 -wal/-shm 会让它更错乱。
#   而最后重启后的健康检查**照样通过**（服务确实还在跑），
#   于是脚本报「恢复成功」，实际线上用的还是旧库 ——
#   你会带着「已经恢复了」的错觉离开，直到下次重启才发现数据不对。
#
#   所以：停不掉就不许往下走。
STOPPED=0
MODE=none
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$APP_NAME" 2>/dev/null; then
    MODE=systemd
    info "停止服务（systemd）..."
    systemctl stop "$APP_NAME"
    STOPPED=1
elif command -v pm2 >/dev/null 2>&1 && pm2 describe "$APP_NAME" >/dev/null 2>&1; then
    MODE=pm2
    info "停止服务（pm2）..."
    pm2 stop "$APP_NAME" >/dev/null
    STOPPED=1
fi

# 「服务是不是还在跑」直接用 HTTP 探针判断，而不是看端口占用：
#   · 端口被别的程序占了不该算「我们的服务在跑」；
#   · 探针通了就一定是它在跑，语义更准；
#   · 顺带不依赖 ss / netstat，跨平台都成立（Linux 上那两个工具的
#     输出格式还不一样，解析起来是自找麻烦）。
service_up() {
    curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1
}

if [[ $STOPPED == 0 ]]; then
    if service_up; then
        if [[ "${FORCE:-0}" == "1" ]]; then
            warn "服务仍在响应，但 FORCE=1 —— 假定你已手工停掉，继续。"
            warn "如果其实没停，恢复会「看起来成功」而线上仍用旧库。"
        else
            echo ""
            fail "没能停掉服务：$PORT 上的 /healthz 仍有响应，而它既不在 systemd 里也不在 pm2 里。
         在服务运行中换库会**看起来成功**（Linux 允许重命名被打开的文件），
         但运行中的进程会继续使用旧库 —— 而健康检查照样通过，你很难发现。

         请先手工停掉它，然后重跑本脚本。找进程：
           ss -ltnp | grep :$PORT        # 或 lsof -i:$PORT
         如果你确认它已经停了、只是脚本检测不到：
           FORCE=1 bash scripts/restore-db.sh \"$SRC\""
        fi
    else
        info "服务没有响应（端口 $PORT 空闲），继续。"
    fi
fi

# ── 2. 保底：把当前库挪开 ────────────────────────────────────
if [[ -f "$DB_PATH" ]]; then
    SAFE="$DB_PATH.before-restore-$(date +%F_%H%M%S)"
    if ! mv "$DB_PATH" "$SAFE" 2>/dev/null; then
        fail "挪不动当前库（$DB_PATH）—— 多半还有进程占着它。
         请确认服务已停：ss -ltnp | grep :$PORT"
    fi
    info "当前库已另存：$SAFE"
fi

# WAL / SHM 必须一起清掉，否则会和恢复的库对不上，SQLite 可能直接报损坏
rm -f "$DB_PATH-wal" "$DB_PATH-shm"

# ── 3. 换上备份 ──────────────────────────────────────────────
cp "$SRC" "$DB_PATH" || fail "复制备份失败"
chmod 600 "$DB_PATH"
info "已恢复：$DB_PATH"

# 先把「备份里有多少账号」记下来，等会儿要拿它核对
WANT_USERS="$(node -e '
  try {
    const D = require("better-sqlite3");
    const db = new D(process.argv[1], { readonly: true });
    process.stdout.write(String(db.prepare("SELECT COUNT(*) c FROM users").get().c));
  } catch (e) { process.stdout.write("ERR"); }
' "$DB_PATH" 2>/dev/null || echo "ERR")"

# ── 4. 起服务 ────────────────────────────────────────────────
case "$MODE" in
    systemd) systemctl start "$APP_NAME" ;;
    pm2)     pm2 start "$APP_NAME" >/dev/null ;;
    none)    warn "服务未由 systemd/pm2 管理，请手动启动" ;;
esac

# ── 5. 核对恢复是否真的生效 ──────────────────────────────────
info "等待服务起来 ..."
OK=0
for _ in $(seq 1 20); do
    curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && { OK=1; break; }
    sleep 1
done

if [[ $OK != 1 ]]; then
    echo ""
    fail "服务没起来。检查日志；若数据库有问题，可用上面那份 .before-restore-* 退回：
           cp \"$DB_PATH.before-restore-*\" \"$DB_PATH\""
fi
info "服务已起来（127.0.0.1:$PORT）"

# ★ 光「服务起来了」不算恢复成功 —— 还要确认它用的是**恢复后**的库。
#   如果服务其实没真正重启（还在用被移走的旧 inode），这里就能看出来。
LIVE="$(curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:$PORT/api/health" 2>/dev/null || echo "")"
LIVE_USERS="$(node -e '
  try { process.stdout.write(String(JSON.parse(process.argv[1]).users)); } catch { process.stdout.write("?"); }
' "$LIVE" 2>/dev/null || echo "?")"

echo ""
echo "════════════════════════════════════════════"
echo "  恢复完成"
echo "    备份里的账号数   : $WANT_USERS"
echo "    服务现在报的账号数 : $LIVE_USERS"
echo "════════════════════════════════════════════"

if [[ "$WANT_USERS" == "$LIVE_USERS" && "$WANT_USERS" != "ERR" && "$WANT_USERS" != "?" ]]; then
    info "两边一致 —— 恢复已生效"
    exit 0
else
    warn "两边对不上！服务可能没有真正重启（仍在使用旧的数据库文件）。"
    warn "请手动重启一次：$([[ "$MODE" == systemd ]] && echo "systemctl restart $APP_NAME" || echo "pm2 restart $APP_NAME")"
    exit 1
fi

#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 健康检查
#
#   bash scripts/healthcheck.sh          # 人看的
#   bash scripts/healthcheck.sh --quiet  # 只在异常时输出（给 cron / 监控用）
#
# 退出码：0 正常 / 1 有异常。可直接挂在监控或 crontab 上。
#
# 检查四件事：
#   1. HTTP 探针 /healthz 是否响应
#   2. /api/health 是否能解析（顺带报出用户数、在线数、运行时长）
#   3. 服务跑的**是不是当前代码**（源码 mtime 是否比启动时刻新）
#   4. 数据库文件是否可读、是否还在增长
#
# 第 3 条是这个项目特别在意的：改了服务端代码却忘了重启，
# 服务会一直跑旧代码，而所有表象都是正常的 —— 排查时极容易被带偏。
# ─────────────────────────────────────────────────────────────

set -uo pipefail

APP_DIR="${APP_DIR:-/opt/habitat-relay}"
QUIET=0
[[ "${1:-}" == "--quiet" ]] && QUIET=1

ok()   { [[ $QUIET == 1 ]] || echo -e "  \033[32m✓\033[0m $*"; }
bad()  { echo -e "  \033[31m✗\033[0m $*"; }
note() { [[ $QUIET == 1 ]] || echo -e "  \033[90m·\033[0m $*"; }

FAILED=0

cd "$APP_DIR" 2>/dev/null || { bad "找不到应用目录 $APP_DIR"; exit 1; }

# ⚠️ 必须走 scripts/config-query.js，不能直接 require src/config。
#    因为 .env 是在 server.js 里加载的，config.js 只认 process.env ——
#    直接 require 会拿不到 .env 的 PORT，退回代码默认值 3000，
#    于是这个检查**永远**报「探针无响应」。会天天误报的检查等于没有检查。
PORT="$(node scripts/config-query.js HTTP_PORT 2>/dev/null || echo 3101)"

[[ $QUIET == 1 ]] || echo "═══ 栖息地 · 健康检查 ═══"

# ── 1. HTTP 探针 ──
if curl -fsS --max-time 5 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then
    ok "HTTP 探针 /healthz 正常（端口 $PORT）"
else
    bad "HTTP 探针无响应（http://127.0.0.1:$PORT/healthz）—— 服务可能没在跑"
    FAILED=1
fi

# ── 2. 详细状态 ──
BODY="$(curl -fsS --max-time 5 "http://127.0.0.1:$PORT/api/health" 2>/dev/null || true)"
if [[ -n "$BODY" ]]; then
    SUMMARY="$(node -e '
      try {
        const d = JSON.parse(process.argv[1]);
        process.stdout.write(`用户 ${d.users} · 会话 ${d.sessions} · 在线 ${d.online} · 已运行 ${d.uptimeSec}s · ${d.env}`);
      } catch { process.stdout.write(""); }
    ' "$BODY" 2>/dev/null || true)"
    [[ -n "$SUMMARY" ]] && ok "/api/health 可解析（$SUMMARY）" || { bad "/api/health 返回的不是合法 JSON"; FAILED=1; }

    # ── 3. 跑的是不是当前代码 ──
    STARTED="$(node -e '
      try { process.stdout.write(String(JSON.parse(process.argv[1]).startedAt || "")); } catch {}
    ' "$BODY" 2>/dev/null || true)"
    if [[ -n "$STARTED" ]]; then
        NEWER="$(node -e '
          const fs = require("fs"), path = require("path");
          const started = new Date(process.argv[1]).getTime();
          const root = process.cwd();
          const files = ["server.js"];
          for (const d of ["src"]) {
            const dir = path.join(root, d);
            if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith(".js")) files.push(path.join(d, f));
          }
          const stale = files.filter((f) => {
            try { return fs.statSync(path.join(root, f)).mtimeMs > started; } catch { return false; }
          });
          process.stdout.write(stale.join(", "));
        ' "$STARTED" 2>/dev/null || true)"
        if [[ -z "$NEWER" ]]; then
            ok "服务跑的是当前代码（启动于 $STARTED）"
        else
            bad "服务跑的是**旧代码**！这些文件比进程还新：$NEWER"
            bad "  → 重启即可：pm2 restart habitat-relay  或  systemctl restart habitat-relay"
            FAILED=1
        fi
    else
        note "服务未报告启动时刻（旧版本？），跳过新鲜度检查"
    fi
else
    bad "/api/health 无响应"
    FAILED=1
fi

# ── 4. 数据库 ──
DB_PATH="$(node scripts/config-query.js DB_PATH 2>/dev/null || echo "")"
if [[ -n "$DB_PATH" && -f "$DB_PATH" ]]; then
    SIZE="$(du -h "$DB_PATH" | cut -f1)"
    ok "数据库可读（$DB_PATH，$SIZE）"
    WAL="${DB_PATH}-wal"
    if [[ -f "$WAL" ]]; then
        WAL_SIZE="$(du -h "$WAL" | cut -f1)"
        # WAL 明显大于主库通常是 checkpoint 没跑（长期高写入），值得提一句
        note "WAL 文件存在（$WAL_SIZE）—— 正常；备份请用 scripts/backup-db.sh，别直接 cp 主库"
    fi
else
    bad "数据库文件不存在（$DB_PATH）"
    FAILED=1
fi

echo ""
if [[ $FAILED == 0 ]]; then
    [[ $QUIET == 1 ]] || echo -e "\033[32m全部正常\033[0m"
    exit 0
else
    echo -e "\033[31m存在异常，见上方 ✗ 项\033[0m"
    exit 1
fi

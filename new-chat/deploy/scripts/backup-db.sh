#!/bin/bash
# ─────────────────────────────────────────────────────────────
# 栖息地 · 数据库备份
#
#   bash scripts/backup-db.sh                 # → /root/habitat-backup/habitat-YYYY-MM-DD_HHMM.db
#   BACKUP_DIR=/data/backup bash scripts/backup-db.sh
#   KEEP_DAYS=7 bash scripts/backup-db.sh
#
# 建议加进 crontab（每天凌晨 3 点，保留 30 天）：
#   0 3 * * * bash /opt/habitat-relay/scripts/backup-db.sh >> /var/log/habitat-backup.log 2>&1
#
# ★ 为什么不用 cp：
#   库开的是 WAL 模式，最近的写入可能还在 habitat.db-wal 里。
#   直接 cp habitat.db 会**丢掉这部分写入**，而且不报错 ——
#   等你真要用备份恢复时才发现少了一段数据。
#   这里走 better-sqlite3 的 .backup()，由 SQLite 自己保证一致性快照。
# ─────────────────────────────────────────────────────────────

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/habitat-relay}"
BACKUP_DIR="${BACKUP_DIR:-/root/habitat-backup}"
KEEP_DAYS="${KEEP_DAYS:-30}"

info() { echo -e "\033[32m[✓]\033[0m $*"; }
fail() { echo -e "\033[31m[✗]\033[0m $*" >&2; exit 1; }

[[ -d "$APP_DIR" ]] || fail "找不到应用目录 $APP_DIR"
cd "$APP_DIR"
mkdir -p "$BACKUP_DIR"

STAMP="$(date +%F_%H%M)"
DEST="$BACKUP_DIR/habitat-$STAMP.db"

# 先问出应用真正在用的库在哪。
# ⚠️ 必须走 config-query.js：直接 require src/config 读不到 .env 的 DB_PATH，
#    会退回默认的 data/habitat.db。而线上很可能按阿里云建议把库放在数据盘
#    （/data/habitat/…）—— 那样要么报「文件不存在」，要么**悄悄备份了一个
#    空的默认库**，等你真要恢复时才发现是空的。
DB_PATH="$(node scripts/config-query.js DB_PATH)"
[[ -n "$DB_PATH" ]] || fail "问不出 DB_PATH（scripts/config-query.js 有问题？）"

# 用应用自己的依赖做备份，不要求系统装 sqlite3 CLI
node -e '
const fs = require("fs");
const Database = require("better-sqlite3");

const dbPath = process.argv[1];
const dest = process.argv[2];

if (!fs.existsSync(dbPath)) {
  console.error("数据库文件不存在：" + dbPath);
  process.exit(1);
}

const db = new Database(dbPath, { readonly: true });

db.backup(dest)
  .then(() => {
    const size = fs.statSync(dest).size;
    console.log(`  源   : ${dbPath}`);
    console.log(`  备份 : ${dest}`);
    console.log(`  大小 : ${(size / 1024).toFixed(1)} KB`);
    db.close();
  })
  .catch((error) => {
    console.error("备份失败：" + error.message);
    process.exit(1);
  });
' "$DB_PATH" "$DEST"

info "备份完成：$DEST"

# ── 清理过期备份 ──
if [[ "$KEEP_DAYS" -gt 0 ]]; then
    DELETED="$(find "$BACKUP_DIR" -name 'habitat-*.db' -type f -mtime "+$KEEP_DAYS" -print -delete | wc -l)"
    [[ "$DELETED" -gt 0 ]] && info "已清理 $DELETED 个超过 ${KEEP_DAYS} 天的备份"
fi

echo ""
echo "现有备份："
ls -lht "$BACKUP_DIR"/habitat-*.db 2>/dev/null | head -5 || echo "  （无）"

#!/usr/bin/env bash
#
# 栖息地 · 一键更新（只覆盖代码文件，不装环境、不碰数据）
#
#   bash update.sh                        自动找最新的更新包
#   bash update.sh habitat-update-xxx.zip 指定某个包
#
# 和 deploy.sh 的分工：
#   deploy.sh —— 首次部署 / 换机器：装 Node、npm ci、配 pm2，重但完整
#   update.sh —— 日常更新：只把新代码覆盖上去，几秒钟，不碰 .env 和 data/
#
# 它做六件事：
#   ① 备份当前代码（出问题一条命令还原）
#   ② 解压更新包（自动处理「内容躺在子文件夹里」的情况）
#   ③ 只覆盖白名单里的文件，绝不碰 .env 和 data/
#   ④ 修权限（应用以 www 用户跑）
#   ⑤ 逐个校验 hash —— 这一步才是关键
#   ⑥ 打印重启指引
#
# 为什么校验是必需的：
#   手工覆盖踩过两个坑，都很隐蔽、都不报错 ——
#     · 镜像默认 alias cp='cp -i'，覆盖时会问「overwrite?」，
#       直接回车 = 不覆盖。于是 cp 看起来执行了、提示符正常返回，
#       文件却一个字节都没变。我排查了半天才发现。
#     · 解压后内容躺在 xxx/ 子文件夹里没移出来，等于白传。
#   这两件事只能靠「事后比对 hash」发现，所以脚本把它做成固定步骤。

set -u

APP_USER="www"          # 应用以哪个用户跑（ps 查过是 www）
KEEP_BACKUPS=5          # 保留最近几个备份

# 用**真正的 cp**，绕过 `alias cp='cp -i'` 的交互提示。
# 这个坑真踩过：cp 会问「overwrite?」，直接回车 = 不覆盖，
# 但命令不报错、提示符正常返回 —— 看起来一切正常，文件其实没变。
# /bin/cp 优先（Linux 上一定有）；没有就退回 command -v 找到的那个。
CP="/bin/cp"
[ -x "$CP" ] || CP="$(command -v cp)"

BOLD=$'\033[1m'; GREEN=$'\033[32m'; RED=$'\033[31m'; YELLOW=$'\033[33m'; DIM=$'\033[2m'; RESET=$'\033[0m'
ok()   { printf "  ${GREEN}✓${RESET} %s\n" "$1"; }
bad()  { printf "  ${RED}✗${RESET} %s\n" "$1"; }
warn() { printf "  ${YELLOW}!${RESET} %s\n" "$1"; }
info() { printf "  ${DIM}·${RESET} %s\n" "$1"; }
hr()   { printf "\n${BOLD}%s${RESET}\n" "$1"; }

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR" || { bad "进不去 $APP_DIR"; exit 1; }

printf "${BOLD}═══════ 栖息地 · 一键更新 ═══════${RESET}\n"
info "项目目录: $APP_DIR"

# ───────── ① 找更新包 ─────────
hr "① 定位更新包"

PKG="${1:-}"
[ -z "$PKG" ] && PKG="$(ls -t *.zip habitat-update-* update-* 2>/dev/null | head -1)"

if [ -z "$PKG" ] || [ ! -e "$PKG" ]; then
  bad "没找到更新包"
  info "用法: bash update.sh <更新包.zip>"
  info "或把 zip 放到 $APP_DIR 里，脚本会自动找最新的"
  exit 1
fi
ok "找到: $PKG"

# ───────── ② 备份 ─────────
hr "② 备份当前代码"

BK_DIR="${BK_DIR:-/root/habitat-deploy-backups}"   # 可用环境变量覆盖（测试时用）
mkdir -p "$BK_DIR"
BK="$BK_DIR/$(date +%Y%m%d-%H%M%S).tar.gz"

# 只备份代码和配置，排除 node_modules / 模型 / 数据（那些又大又不该动）
tar czf "$BK" \
  --exclude='node_modules' --exclude='public/models' --exclude='data' \
  --exclude='*.log' --exclude='habitat-update-*' --exclude='*.zip' \
  . 2>/dev/null

if [ ! -s "$BK" ]; then
  bad "备份失败 —— 为了安全，停止更新"
  exit 1
fi
ok "备份到 $BK  ($(du -h "$BK" | cut -f1))"
ls -t "$BK_DIR"/*.tar.gz 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f
info "（只保留最近 $KEEP_BACKUPS 个）"

# ───────── ③ 准备更新源 ─────────
hr "③ 准备更新文件"

TMP=""
SRC=""
if [ -d "$PKG" ]; then
  SRC="$PKG"
elif echo "$PKG" | grep -qi '\.zip$'; then
  TMP="$(mktemp -d)"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q -o "$PKG" -d "$TMP" || { bad "解压失败"; rm -rf "$TMP"; exit 1; }
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import zipfile,sys;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$PKG" "$TMP" \
      || { bad "解压失败"; rm -rf "$TMP"; exit 1; }
  else
    bad "既没有 unzip 也没有 python3，无法解压"
    info "装一个: yum install -y unzip"
    rm -rf "$TMP"; exit 1
  fi
  # 解压结果可能直接是文件，也可能套了一层文件夹
  if [ -f "$TMP/server.js" ]; then
    SRC="$TMP"
  else
    SUB="$(find "$TMP" -maxdepth 2 -name server.js -printf '%h\n' 2>/dev/null | head -1)"
    SRC="${SUB:-$TMP}"
  fi
else
  bad "不认识的格式: $PKG"
  exit 1
fi

if [ ! -f "$SRC/server.js" ]; then
  bad "更新包里没有 server.js —— 是不是传错文件了？"
  [ -n "$TMP" ] && rm -rf "$TMP"
  exit 1
fi
ok "更新源: $SRC"

# ───────── ④ 覆盖 ─────────
hr "④ 覆盖文件"

# 白名单。**刻意不含 .env 和 data/** —— 那是服务器独有的，覆盖就出事。
FILES=(server.js package.json check-turn.js find-turn.sh)
DIRS=(src public)

COPIED=0
for f in "${FILES[@]}"; do
  if [ -f "$SRC/$f" ]; then
    # /bin/cp 直接调用真正的 cp，绕过 alias cp='cp -i' 的交互提示
    if "$CP" -f "$SRC/$f" "$APP_DIR/$f" 2>/dev/null; then
      ok "$f"; COPIED=$((COPIED + 1))
    else
      bad "$f 复制失败"
    fi
  fi
done
for d in "${DIRS[@]}"; do
  if [ -d "$SRC/$d" ]; then
    if "$CP" -rf "$SRC/$d/." "$APP_DIR/$d/" 2>/dev/null; then
      ok "$d/  （整个目录）"; COPIED=$((COPIED + 1))
    else
      bad "$d/ 复制失败"
    fi
  fi
done

# ───────── ④b 清理已废弃的文件 ─────────
hr "④b 清理已废弃的模块"

# ⚠️ 上面是 `cp -rf`，**只合并不删除** —— 服务器上已经没用的文件会一直留着。
#    这里按**明确名单**清理，不是通配删除（通配会把用户自己放的东西一起清掉）。
#
# 2026-09-21：语音转文字整体移除。这些文件在新代码里已无人引用，
# 但**不是垃圾** —— 不删只是白占空间；删掉是为了不再有误导（77MB 模型、
# 一个永远返回 404 的 /api/stt 背后可能还留着旧实现）。
# 只删确知属于该功能的路径，且删前逐个打印，方便回溯。
OBSOLETE=(
  "src/stt.js"
  "pull-models.js"
  "public/models"
  "public/vendor/opencc-t2cn.js"
)
for rel in "${OBSOLETE[@]}"; do
  if [ -e "$APP_DIR/$rel" ]; then
    # ⚠️ 路径必须限定在应用目录内，防止拼出意外路径（rel 来自上面写死的名单）
    case "$APP_DIR/$rel" in
      "$APP_DIR"/*)
        rm -rf "$APP_DIR/$rel" 2>/dev/null \
          && info "已清理废弃：$rel" \
          || warn "清理失败（可手动删）：$rel"
        ;;
      *) warn "跳过可疑路径：$rel" ;;
    esac
  fi
done
# vendor 目录若已空，一并收掉（只在该目录确实存在且为空时）
[ -d "$APP_DIR/public/vendor" ] && [ -z "$(ls -A "$APP_DIR/public/vendor" 2>/dev/null)" ] \
  && rmdir "$APP_DIR/public/vendor" 2>/dev/null && info "已清理空目录：public/vendor"

if [ "$COPIED" -eq 0 ]; then
  bad "一个文件都没覆盖 —— 更新包里没有预期内容"
  exit 1
fi

# update.sh 的**自我更新**要用到它的新版本，而临时解压目录在校验之后就会被删掉 ——
# 所以先把新版本挪到一个能活到脚本结束的临时文件里（见文件末尾的 ⑧）。
NEW_UPDATE_SH="$APP_DIR/.update.sh.new"
rm -f "$NEW_UPDATE_SH" 2>/dev/null || true
[ -f "$SRC/update.sh" ] && "$CP" -f "$SRC/update.sh" "$NEW_UPDATE_SH" 2>/dev/null || true

# ⚠️ 临时解压目录要留到校验之后才能删 —— 校验就是拿它跟线上文件比对。
# 提前删掉的话，check() 里的源文件全都不存在，会一路「通过」，
# 等于校验形同虚设。这个坑很隐蔽：脚本不报错、结果还显示全绿。
# （所以下面校验完才真正清理。）

# ───────── ⑤ 权限 ─────────
hr "⑤ 修正权限"
if id "$APP_USER" >/dev/null 2>&1; then
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"
  ok "已设为 $APP_USER:$APP_USER（应用就是这个用户跑的，不改会读不到新文件）"
else
  warn "系统里没有 $APP_USER 用户，跳过 chown"
fi

# ───────── ⑤b 依赖 ─────────
hr "⑤b 安装依赖"
# package.json 里新增依赖时必须装一次（比如 Web Push 用的 web-push）。
# ⚠️ 不装的话**不会启动报错** —— 是 require 在运行时失败，
#    表现为「功能静默不可用」，比启动就崩更难排查。
# 装失败不中断更新：核心功能不受影响，只是那一项用不了。
if [ -f "$APP_DIR/package.json" ]; then
  if command -v npm >/dev/null 2>&1; then
    if (cd "$APP_DIR" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1); then
      ok "依赖已就绪"
    else
      warn "npm install 失败 —— 新功能可能不可用，其它功能不受影响"
    fi
  else
    warn "找不到 npm，跳过依赖安装"
  fi
fi

# ───────── ⑥ 校验 ─────────
hr "⑥ 校验 hash（这一步才是关键）"

# 注意：这里比的是「刚复制的源文件」和「线上文件」。
# 不写死期望值 —— 那样每次更新都要改脚本。两边一致就说明复制真的成功了。
FAIL=0

# 提取 hash 前 12 位。
# ⚠️ 不能直接 `cut -c1-12`：GNU coreutils 在文件名含特殊字符（比如 Windows
# 路径里的反斜杠）时会给**整行**加一个 `\` 前缀，于是前 12 个字符变成
# 「\ + 11 位 hash」，和另一边永远对不上，校验会全红 —— 而文件其实复制对了。
# 所以先按 64 位十六进制串把 hash 抠出来，再截断。
hash12() { sha256sum "$1" 2>/dev/null | grep -oE '[0-9a-f]{64}' | head -1 | cut -c1-12; }

check() {
  local rel="$1"
  [ -f "$SRC/$rel" ] || return 0
  if [ ! -f "$APP_DIR/$rel" ]; then
    printf "  ${RED}✗${RESET} %-24s **文件缺失**\n" "$rel"; FAIL=$((FAIL + 1)); return
  fi
  local a b
  a="$(hash12 "$SRC/$rel")"
  b="$(hash12 "$APP_DIR/$rel")"
  if [ "$a" = "$b" ] && [ -n "$a" ]; then
    printf "  ${GREEN}✓${RESET} %-24s %s\n" "$rel" "$b"
  else
    printf "  ${RED}✗${RESET} %-24s 源 %s / 线上 %s\n" "$rel" "$a" "$b"
    FAIL=$((FAIL + 1))
  fi
}

for f in "${FILES[@]}"; do check "$f"; done
for f in src/config.js src/relay.js src/store.js src/push.js public/app.js public/index.html public/styles.css public/relay-client.js public/sw.js; do check "$f"; done

# 校验完了，这时才能安全清理临时解压目录
[ -n "$TMP" ] && rm -rf "$TMP"

# ───────── 结果 ─────────
hr "⑦ 结果"

if [ "$FAIL" -gt 0 ]; then
  bad "$FAIL 个文件校验不通过 —— 复制没真正生效"
  info "还原: tar xzf $BK -C $APP_DIR"
  exit 1
fi

ok "全部文件校验通过，代码已就位"
printf "\n${BOLD}${YELLOW}═══ 还差最后一步：重启应用 ═══${RESET}\n"
cat <<EOF

  宝塔面板 → 网站 → Node 项目 → habitat → 先「停止」再「启动」

  为什么不能只点「重启」：实测遇到过只点重启没换进程的情况，先停再起最稳。

  重启后看日志（宝塔面板 → Node 项目 → 日志），确认这两行：
    [store] 已把老库迁移到 data/db/app.db
    [config] TURN 自检 ✓ 可达  turn:dkj0314.online:3478?transport=udp

  出问题要还原：
    tar xzf $BK -C $APP_DIR
    然后重启

EOF

# ───────── ⑧ 自更新 ─────────
# ⚠️ update.sh **不在** ④ 的覆盖清单里，这是刻意的：
#    bash 是边读边执行的，运行途中替换自己，后半段可能读到残缺内容。
#
#    但这就带来一个**自举问题**：脚本永远更新不了自己，
#    于是「本次新增的步骤」要等下一次才生效。
#    实测踩过：新加的「⑤b 安装依赖」没跑 → web-push 没装上 →
#    而服务端只会在运行时静默降级（不报错、功能不可用），很难查。
#
#    所以把自我替换放在**最后一条语句** —— 此时脚本已经读完，替换是安全的。
#    代价是脚本自身的改动要下次执行才生效，所以这里明确提示再跑一次。
if [ -f "$NEW_UPDATE_SH" ]; then
  SELF_DIFF=0
  cmp -s "$NEW_UPDATE_SH" "$APP_DIR/update.sh" || SELF_DIFF=1
  if [ "$SELF_DIFF" = "1" ]; then
    if "$CP" -f "$NEW_UPDATE_SH" "$APP_DIR/update.sh" 2>/dev/null; then
      chmod +x "$APP_DIR/update.sh" 2>/dev/null || true
      printf "\n${BOLD}${YELLOW}═══ update.sh 自身也有更新 ═══${RESET}\n"
      echo "  已替换为新版本，但它的改动**下次执行才生效** ——"
      echo "  请再跑一次：bash update.sh"
      echo "  （新版本里如果有「安装依赖」这类新步骤，不重跑就不会执行）"
      printf "\n"
    fi
  fi
fi

/**
 * 验证「部署包」各部分之间不自相矛盾。
 *
 * 背景（真实故障，本次才发现）：
 *   server/deploy.sh 往 .env 里写 PORT=3000，nginx.conf.example 反代 :3000，
 *   而 ecosystem.config.js 注入 PORT=3101。
 *   由于应用加载 .env 的规则是「只填充尚未设置的键」，
 *   pm2 注入的 3101 会**盖掉** .env 里的 3000 ——
 *   于是应用监听 3101，nginx 却去连 3000，部署完直接 502。
 *
 *   更糟的是这不会有任何报错：服务日志一切正常、健康检查（脚本里写的是 3000）
 *   反而会「失败」，于是人往「服务没起来」的方向查，怎么查都不对。
 *
 *   这类「两个文件各说各话、谁都没报错」的问题，靠人眼审查不可靠 ——
 *   所以做成断言。同类的还查了：
 *     · schema.sql 与 store.js 的建表语句是否一致
 *     · package.json 里的脚本指向的文件是否真的在包里
 *     · nginx 模板是否带了 WebSocket 升级头（少了它通话与实时消息全废）
 *     · 各 shell 脚本语法是否合法
 *
 * 用法：node verify-deploy-consistency.js
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

let pass = 0, fail = 0;
const check = (n, ok, d) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${n}${d ? "  " + d : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${n}${d ? "  " + d : ""}`); fail++; }
};

/* 两个根目录可以用环境变量改掉 —— 这样「注入缺陷验证断言有效性」时
   可以在临时目录里造一份坏数据来跑，**不必去改仓库里的真文件**。
   改真文件的做法挡不住信号终止：进程被杀时文件就留在被改坏的状态了。 */
const SERVER = process.env.HABITAT_SERVER_DIR || __dirname;
const DEPLOY = process.env.HABITAT_DEPLOY_DIR || path.join(__dirname, "..", "deploy");

/* git autocrlf 可能把文件写成 CRLF；跨行匹配会被 \r 打断，统一先规整 */
const read = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const exists = (p) => fs.existsSync(p);

if (!exists(DEPLOY)) {
  console.error(`\n找不到部署包目录：${DEPLOY}\n`);
  process.exit(1);
}

/* ─────────────────────────────────────────────────────────
   1. 端口必须处处一致
   ───────────────────────────────────────────────────────── */
console.log("\n1. 端口一致性（三处不一致 = nginx 502，且不报错）");

const envExample = read(path.join(DEPLOY, ".env.example"));
const canonical = (envExample.match(/^PORT=(\d+)/m) || [])[1];
check("部署包 .env.example 里能读到 PORT", Boolean(canonical), canonical ? `= ${canonical}` : "没找到 PORT=");

if (canonical) {
  /* .env.example（部署包）与 server/.env.example（开发）应当一致，
     否则「开发在 3101、线上在别处」会让排查凭空多一层困惑 */
  const devEnvExample = read(path.join(SERVER, ".env.example"));
  const devPort = (devEnvExample.match(/^PORT=(\d+)/m) || [])[1];
  check("部署包与开发用的 .env.example 端口一致", devPort === canonical,
    devPort === canonical ? `都是 ${canonical}` : `部署包 ${canonical} vs 开发 ${devPort}`);

  /* pm2 注入的 PORT —— 它优先级**高于** .env，所以这里最容易被忽略 */
  const eco = read(path.join(DEPLOY, "config", "ecosystem.config.js"));
  const ecoPort = (eco.match(/PORT:\s*(\d+)/) || [])[1];
  check("ecosystem.config.js 注入的 PORT 一致", ecoPort === canonical,
    ecoPort === canonical ? `= ${canonical}` : `是 ${ecoPort}，但 .env.example 是 ${canonical}（pm2 会盖掉 .env）`);

  /* 开发仓库里那份 ecosystem 也必须同步，否则两处会各自漂移 */
  const ecoDev = read(path.join(SERVER, "ecosystem.config.js"));
  const ecoDevPort = (ecoDev.match(/PORT:\s*(\d+)/) || [])[1];
  check("server/ecosystem.config.js 与部署包版本端口一致", ecoDevPort === canonical,
    ecoDevPort === canonical ? `= ${canonical}` : `server 版是 ${ecoDevPort}`);

  /* nginx 反代目标 */
  const nginx = read(path.join(DEPLOY, "config", "nginx.conf"));
  const nginxPorts = [...nginx.matchAll(/proxy_pass\s+http:\/\/127\.0\.0\.1:(\d+)/g)].map((m) => m[1]);
  const nginxBad = nginxPorts.filter((p) => p !== canonical);
  check("nginx.conf 所有 proxy_pass 都指向同一端口", nginxPorts.length > 0 && nginxBad.length === 0,
    nginxPorts.length === 0 ? "一个 proxy_pass 都没找到"
      : (nginxBad.length ? `有 ${nginxBad.join(", ")} 与 ${canonical} 不符` : `${nginxPorts.length} 处均为 ${canonical}`));

  /* 开发仓库里的 nginx 模板同样要对齐 */
  const nginxDev = read(path.join(SERVER, "nginx.conf.example"));
  const nginxDevPorts = [...nginxDev.matchAll(/proxy_pass\s+http:\/\/127\.0\.0\.1:(\d+)/g)].map((m) => m[1]);
  check("server/nginx.conf.example 与部署包端口一致",
    nginxDevPorts.length > 0 && nginxDevPorts.every((p) => p === canonical),
    nginxDevPorts.every((p) => p === canonical) ? `均为 ${canonical}` : `是 ${nginxDevPorts.join(", ")}`);

  /* deploy.sh 里写进 .env 的 PORT */
  const deploySh = read(path.join(DEPLOY, "scripts", "deploy.sh"));
  const deployPort = (deploySh.match(/^PORT=(\d+)/m) || [])[1];
  check("部署脚本写进 .env 的 PORT 一致", deployPort === canonical,
    deployPort === canonical ? `= ${canonical}` : `是 ${deployPort}`);

  /* 冒烟检查必须探应用真正监听的端口。
     写成别的端口时，服务明明是好的，脚本却报「健康检查失败」。 */
  const smoke = (deploySh.match(/127\.0\.0\.1:\$PORT\/healthz/) || [])[0];
  check("部署脚本的冒烟检查探的是同一个端口", Boolean(smoke),
    smoke ? "用 $PORT 变量，天然跟随" : "冒烟检查里的端口与 PORT 不是同一个来源");

  /* systemd 单元也一样 */
  const unit = read(path.join(DEPLOY, "config", "habitat-relay.service"));
  const unitPort = (unit.match(/^Environment=PORT=(\d+)/m) || [])[1];
  check("systemd 单元的 PORT 一致", unitPort === canonical,
    unitPort === canonical ? `= ${canonical}` : `是 ${unitPort}`);
}

/* ─────────────────────────────────────────────────────────
   2. schema.sql 与 store.js 必须描述同一个结构
   ───────────────────────────────────────────────────────── */
console.log("\n2. 数据库：schema.sql 与 store.js 是否一致");

/* 两份都用同样的写法，可以共用一套解析 */
function parseTables(sql) {
  const out = {};
  for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+(\w+)\s*\(([\s\S]*?)\n\s*\);/g)) {
    const [, name, body] = m;
    const cols = body
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("--"))
      /* 列定义行形如 `id TEXT PRIMARY KEY,`；跳过 FOREIGN KEY 这类表级约束 */
      .filter((l) => !/^(FOREIGN|PRIMARY|UNIQUE|CHECK|CONSTRAINT)\s/i.test(l))
      .map((l) => (l.match(/^(\w+)\s/) || [])[1])
      .filter(Boolean);
    out[name] = cols;
  }
  return out;
}

const storeSrc = read(path.join(SERVER, "src", "store.js"));
const schemaSrc = read(path.join(DEPLOY, "database", "schema.sql"));
const storeTables = parseTables(storeSrc);
const schemaTables = parseTables(schemaSrc);

check("从 store.js 解析出了建表语句", Object.keys(storeTables).length > 0,
  Object.keys(storeTables).join(", "));
check("从 schema.sql 解析出了建表语句", Object.keys(schemaTables).length > 0,
  Object.keys(schemaTables).join(", "));

for (const t of Object.keys(storeTables)) {
  const a = storeTables[t];
  const b = schemaTables[t];
  if (!b) { check(`表 ${t} 在 schema.sql 中存在`, false, "schema.sql 里没有这张表"); continue; }
  const missing = a.filter((c) => !b.includes(c));
  const extra = b.filter((c) => !a.includes(c));
  check(`表 ${t} 的列与 store.js 一致`, missing.length === 0 && extra.length === 0,
    missing.length || extra.length
      ? `${missing.length ? "schema.sql 缺：" + missing.join(",") : ""}${extra.length ? " schema.sql 多：" + extra.join(",") : ""}`
      : `${a.length} 列`);
}

/* 索引名也要对得上：索引缺失不会报错，只是查询变慢 */
const storeIdx = [...storeSrc.matchAll(/CREATE INDEX IF NOT EXISTS\s+(\w+)/g)].map((m) => m[1]).sort();
const schemaIdx = [...schemaSrc.matchAll(/CREATE INDEX IF NOT EXISTS\s+(\w+)/g)].map((m) => m[1]).sort();
check("索引与 store.js 一致", storeIdx.join(",") === schemaIdx.join(","),
  storeIdx.join(",") === schemaIdx.join(",") ? storeIdx.join(", ") : `store: ${storeIdx.join(",")} / schema: ${schemaIdx.join(",")}`);

/* ─────────────────────────────────────────────────────────
   3. 包里的脚本不能指向没打进来的文件
   ───────────────────────────────────────────────────────── */
console.log("\n3. 部署包：脚本引用的文件是否都在包里");

const packSh = read(path.join(DEPLOY, "scripts", "pack.sh"));
/* pack.sh 里那句 `for f in ...; do` 决定后端复制哪些文件 */
const copiedLine = (packSh.match(/for f in ([^;]+); do/) || [])[1] || "";
const copiedFiles = copiedLine.split(/\s+/).filter(Boolean);
check("从 pack.sh 解析出后端复制清单", copiedFiles.length > 0, copiedFiles.join(", "));

/* 这些是额外整目录复制的 */
const copiedDirs = [...packSh.matchAll(/cp -r "\$SERVER\/(\w+)"/g)].map((m) => m[1]);
check("解析出整目录复制项（src）", copiedDirs.includes("src"), copiedDirs.join(", ") || "无");

/* KEEP 列表：被保留下来的运行时脚本 */
const keepMatch = packSh.match(/const KEEP = \[([^\]]+)\]/);
const kept = keepMatch ? [...keepMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
check("从 pack.sh 解析出保留的脚本清单", kept.length > 0, kept.join(", "));

const pkg = JSON.parse(read(path.join(SERVER, "package.json")));
const dangling = [];
for (const name of kept) {
  const cmd = pkg.scripts?.[name];
  if (!cmd) { dangling.push(`${name}（package.json 里没有这个脚本）`); continue; }
  /* 只校验 `node xxx.js` 形式；pm2 那几条跑的是 ecosystem.config.js，
     它由 deploy.sh 单独复制到应用目录，单独判。 */
  const m = cmd.match(/^node\s+(\S+\.js)$/);
  if (m) {
    const target = m[1];
    if (!copiedFiles.includes(target)) dangling.push(`${name} → ${target}（pack.sh 没复制它）`);
  }
}
check("保留下来的脚本都不指向包外的文件", dangling.length === 0,
  dangling.length ? dangling.join("；") : `${kept.length} 个脚本的目标文件都在复制清单里`);

/* pm2 那几条依赖 ecosystem.config.js，确认 deploy.sh 确实会放过去。
   注意目标写法是 "$APP_DIR/ecosystem.config.js" —— 引号在**文件名之后**，
   所以匹配到 "$APP_DIR/ 为止即可，别要求后面紧跟引号（第一版就是这么写错的，
   代码明明是对的，却被自己的正则判成缺文件）。 */
const deployShForCopy = read(path.join(DEPLOY, "scripts", "deploy.sh"));
check("deploy.sh 会把 ecosystem.config.js 放进应用目录",
  /cp\s+"\$PKG_ROOT\/config\/ecosystem\.config\.js"\s+"\$APP_DIR\//.test(deployShForCopy),
  "");

/* ── 运维脚本必须通过 config-query.js 读配置 ──
   直接 `require("src/config")` 是**读不到 .env 的**：.env 的加载写在
   server.js 里，不在 config.js 里，于是 config 会退回代码默认值
   （PORT 默认 3000，DB_PATH 默认 data/habitat.db）。
   线上 .env 写的是 3101，脚本却去探 3000 —— healthcheck.sh 于是**每次都报
   「探针无响应」**。服务明明是好的，检查却天天报警；而会天天误报的检查
   等于没有检查。DB_PATH 更阴：按阿里云建议放数据盘时，备份会**悄悄备份
   一个空的默认库**，等你真要恢复时才发现是空的。

   这个是端到端跑起来才暴露的 —— 静态检查全都过，因为文件都在、语法都对。 */
const CONFIG_READERS = ["healthcheck.sh", "backup-db.sh", "restore-db.sh"];
const naive = [];
const viaHelper = [];
for (const f of CONFIG_READERS) {
  const p = path.join(DEPLOY, "scripts", f);
  if (!exists(p)) continue;
  const src = read(p);
  if (/["']src["']\s*,\s*["']config["']/.test(src)) naive.push(f);
  if (src.includes("config-query.js")) viaHelper.push(f);
}
check("运维脚本不直接 require src/config（那样读不到 .env）", naive.length === 0,
  naive.length ? `这些还在直接读：${naive.join(", ")}` : `${CONFIG_READERS.length} 个脚本都没踩`);

check("运维脚本通过 config-query.js 读配置", viaHelper.length === CONFIG_READERS.length,
  viaHelper.length === CONFIG_READERS.length
    ? viaHelper.join(", ")
    : `只有 ${viaHelper.join(", ")} 用了（共 ${CONFIG_READERS.length} 个）`);

/* config-query.js 自己也要真的在包里 —— 少了它上面那些脚本全会退化成默认值 */
check("config-query.js 在部署包里", exists(path.join(DEPLOY, "scripts", "config-query.js")), "");

/* ── restore-db.sh 的安全保护 ──
   它是**出事时才会用到**的脚本，而恰恰最不能坏 —— 一份没验证过的恢复流程
   等于没有恢复流程。两个关键保护：

     1. 停不掉服务就拒绝换库。Linux 允许 rename 一个被打开的文件，所以
        「在服务运行时换库」会**看起来成功**：mv 成功、cp 成功、健康检查也过，
        但运行中的进程仍持有旧 inode，继续往已被移走的文件里写 ——
        你带着「已恢复」的错觉离开，直到下次重启才发现数据不对。
     2. 恢复后核对「服务报的账号数 == 恢复后的库」。光「服务起来了」不算数。

   这两条都是把它真跑起来才发现的（静态检查当时全绿），所以在这里钉住，
   免得日后被当成啰嗦代码顺手删掉。 */
const restoreSrc = exists(path.join(DEPLOY, "scripts", "restore-db.sh"))
  ? read(path.join(DEPLOY, "scripts", "restore-db.sh")) : "";
check("restore-db.sh：停不掉服务时拒绝换库（否则恢复会假成功）",
  /没能停掉服务/.test(restoreSrc) && /service_up/.test(restoreSrc),
  restoreSrc ? "" : "文件不存在");
check("restore-db.sh：恢复后核对是否真的生效（服务报的账号数 vs 库）",
  /WANT_USERS/.test(restoreSrc) && /LIVE_USERS/.test(restoreSrc), "");
check("restore-db.sh：换库前留下可回退的副本",
  /before-restore-/.test(restoreSrc), "");

/* 自测脚本必须覆盖恢复流程 —— 否则这条最要紧的路又变成没人跑过的代码 */
const vpSrc = exists(path.join(DEPLOY, "scripts", "verify-package.sh"))
  ? read(path.join(DEPLOY, "scripts", "verify-package.sh")) : "";
check("verify-package.sh 覆盖了恢复流程",
  /restore-db\.sh/.test(vpSrc) && /拒绝换库/.test(vpSrc),
  vpSrc ? "" : "文件不存在");

/* ⚠️ verify-package.sh 里的临时目录必须用 cygpath -m（正斜杠）。
   用 -w 会给 C:\... 反斜杠：node 认得，但 **bash 不认** ——
   rm / mkdir 会把它当怪文件名然后静默失败，上一次的数据库残留下来，
   表现成「建账号失败」「users 应为 1 实际 2」这类看着像功能坏了的现象。 */
check("verify-package.sh 用 cygpath -m（-w 的反斜杠 bash 不认）",
  /cygpath -m/.test(vpSrc) && !/cygpath -w/.test(vpSrc), "");

/* ─────────────────────────────────────────────────────────
   4. nginx 模板必须带 WebSocket 升级头
   ───────────────────────────────────────────────────────── */
console.log("\n4. nginx 模板：WebSocket 升级头");

for (const [label, file] of [
  ["部署包", path.join(DEPLOY, "config", "nginx.conf")],
  ["开发仓库", path.join(SERVER, "nginx.conf.example")],
]) {
  const src = read(file);
  const relayBlock = (src.match(/location\s+\/relay\s*\{([\s\S]*?)\n\s*\}/) || [])[1] || "";
  check(`${label}：有 /relay 段`, relayBlock.length > 0, "");
  if (!relayBlock) continue;
  check(`${label}：/relay 转发了 Upgrade 头`, /proxy_set_header\s+Upgrade\s+\$http_upgrade;/.test(relayBlock), "");
  check(`${label}：/relay 的 Connection 是 upgrade`, /proxy_set_header\s+Connection\s+"?upgrade"?;/.test(relayBlock), "");
  /* 通话是长连接，超时太短会中途断线 */
  const readTimeout = (relayBlock.match(/proxy_read_timeout\s+(\d+)s/) || [])[1];
  check(`${label}：/relay 的读超时足够长（通话是长连接）`,
    Number(readTimeout) >= 3600, readTimeout ? `${readTimeout}s` : "没设置 proxy_read_timeout");
}

/* ─────────────────────────────────────────────────────────
   5. 各 shell 脚本语法必须合法
   ───────────────────────────────────────────────────────── */
console.log("\n5. shell 脚本语法");

const shFiles = [
  path.join(DEPLOY, "scripts", "pack.sh"),
  path.join(DEPLOY, "scripts", "deploy.sh"),
  path.join(DEPLOY, "scripts", "backup-db.sh"),
  path.join(DEPLOY, "scripts", "restore-db.sh"),
  path.join(DEPLOY, "scripts", "healthcheck.sh"),
  /* 这个不进包（它是打包后用来验包的），但同样要在 Linux 上跑，所以一起查 */
  path.join(DEPLOY, "scripts", "verify-package.sh"),
  path.join(SERVER, "deploy.sh"),
];
for (const f of shFiles) {
  if (!exists(f)) { check(`${path.basename(f)} 存在`, false, "文件不存在"); continue; }
  try {
    /* bash -n：只做语法检查，不执行 */
    execFileSync("bash", ["-n", f], { stdio: "pipe" });
    check(`${path.basename(f)} 语法合法`, true, "");
  } catch (error) {
    const msg = String(error.stderr || error.message).split("\n")[0];
    check(`${path.basename(f)} 语法合法`, false, msg);
  }
}

/* 换行符必须是 LF。
   Windows 上 core.autocrlf=true 会把 .sh 签出成 CRLF，而带 CRLF 的脚本
   在 Linux 上会报 `$'\r': command not found` —— 报错位置常指向第一行，
   看着像脚本本身写坏了，排查很容易跑偏。
   仓库根部的 .gitattributes 已强制 `*.sh text eol=lf`，这里再钉一道：
   万一有人改了 .gitattributes 或本地绕过，至少回归会红。
   注意必须读**原始**内容 —— 上面的 read() 会把 \r\n 规整掉，用它会永远查不出来。 */
const crlf = [];
for (const f of shFiles) {
  if (!exists(f)) continue;
  if (fs.readFileSync(f, "utf8").includes("\r\n")) crlf.push(path.basename(f));
}
check("shell 脚本都是 LF 换行（CRLF 在 Linux 上跑不起来）", crlf.length === 0,
  crlf.length ? `这些是 CRLF：${crlf.join(", ")}` : `${shFiles.length} 个脚本均为 LF`);

/* .gitattributes 必须还在守着 —— 它才是让「刚 clone 下来就是 LF」成立的东西。
   只靠这一条断言不够：断言跑在已经签出之后，而 .gitattributes 管的是签出那一刻。 */
const ga = exists(path.join(__dirname, "..", "..", ".gitattributes"))
  ? read(path.join(__dirname, "..", "..", ".gitattributes")) : "";
check(".gitattributes 强制 *.sh 用 LF 签出",
  /^\*\.sh\s+text\s+eol=lf\s*$/m.test(ga),
  /^\*\.sh\s+text\s+eol=lf\s*$/m.test(ga) ? "" : "没找到 `*.sh text eol=lf`");

/* ─────────────────────────────────────────────────────────
   6. 部署包结构完整
   ───────────────────────────────────────────────────────── */
console.log("\n6. 部署包结构");

const required = [
  "README.md",
  ".env.example",
  "database/schema.sql",
  "database/init.js",
  "config/nginx.conf",
  "config/ecosystem.config.js",
  "config/habitat-relay.service",
  "scripts/pack.sh",
  "scripts/deploy.sh",
  "scripts/backup-db.sh",
  "scripts/restore-db.sh",
  "scripts/healthcheck.sh",
  "scripts/config-query.js",
];
const absent = required.filter((rel) => !exists(path.join(DEPLOY, rel)));
check("五个分区该有的文件都在", absent.length === 0,
  absent.length ? `缺：${absent.join(", ")}` : `${required.length} 个文件齐全`);

/* 装配产物不该被提交进仓库（77MB 的模型副本 + 两份代码，必然漂移） */
const gitignore = exists(path.join(DEPLOY, ".gitignore")) ? read(path.join(DEPLOY, ".gitignore")) : "";
check("dist/ 已加入 .gitignore（否则 77MB 副本会入库）", /^\s*dist\/\s*$/m.test(gitignore), "");

/* 部署包里绝不能出现密钥与本地数据 */
const leaked = [];
for (const rel of ["backend/.env", ".env", "backend/data", "data"]) {
  if (exists(path.join(DEPLOY, rel))) leaked.push(rel);
}
check("部署包里没有 .env / data（密钥与本地测试库）", leaked.length === 0,
  leaked.length ? `发现：${leaked.join(", ")}` : "");

console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
process.exit(fail === 0 ? 0 : 1);

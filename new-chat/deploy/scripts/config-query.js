#!/usr/bin/env node
/**
 * 打印应用配置里的某个值 —— 供 shell 脚本调用。
 *
 *   node scripts/config-query.js HTTP_PORT   → 3101
 *   node scripts/config-query.js DB_PATH     → /opt/habitat-relay/data/habitat.db
 *   node scripts/config-query.js all         → 整个配置（JSON）
 *
 * ── 为什么需要这个小东西 ──
 *
 * healthcheck.sh / backup-db.sh / restore-db.sh 都要知道「服务监听哪个端口」
 * 和「数据库在哪」。最直觉的写法是直接 require 应用的 src/config：
 *
 *     node -e 'require("./src/config").HTTP_PORT'
 *
 * **但这样读不到 .env。** 因为 .env 的加载写在 server.js 里，不在 config.js 里 ——
 * config.js 只认 process.env，拿不到就退回**代码里的默认值**（PORT 默认 3000）。
 *
 * 后果：线上 .env 写的是 PORT=3101，脚本却以为服务在 3000 上，
 * 于是 healthcheck.sh **每次都报「探针无响应」**。服务明明是好的，
 * 检查却天天报警 —— 而会天天误报的检查等于没有检查，人很快就不看了。
 * DB_PATH 同理：如果按阿里云建议指到数据盘（/data/habitat/…），
 * backup-db.sh 会去找默认的 data/habitat.db，备份要么报「文件不存在」，
 * 要么**悄悄备份了一个空的默认库**，等你真要恢复时才发现是空的。
 *
 * 所以这里用与 server.js **完全相同的规则**先加载 .env，再取配置。
 * 规则是「只填充尚未设置的键」—— 这样 systemd / pm2 / Docker 注入的
 * 真实环境变量优先级更高，不会被仓库里那份开发用 .env 盖掉。
 */

const fs = require("fs");
const path = require("path");

const APP_DIR = path.join(__dirname, "..");

/* 与 server.js 的 loadEnv 保持一致的解析规则：
   支持引号、注释、export 前缀、CRLF；已存在的环境变量优先。 */
(function loadEnv() {
  let content;
  try {
    content = fs.readFileSync(path.join(APP_DIR, ".env"), "utf8");
  } catch {
    return; // 没有 .env 就依赖外部注入的环境变量
  }
  const unquote = (v) => {
    let s = String(v).trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
    return s;
  };
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, "").trim();
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] === undefined) process.env[key] = unquote(line.slice(eq + 1));
  }
})();

const CONFIG = require(path.join(APP_DIR, "src", "config"));

const key = process.argv[2];

if (!key) {
  console.error("用法：node scripts/config-query.js <键名>   例如 HTTP_PORT / DB_PATH / all");
  process.exit(2);
}

if (key === "all") {
  /* 只输出可安全展示的部分：TOKEN_SECRET 这类密钥绝不打印 */
  const SAFE = [
    "NODE_ENV", "IS_PROD", "HTTP_PORT", "HOST", "WS_PATH", "DB_PATH",
    "PUBLIC_URL", "CORS_ORIGIN", "TRUST_PROXY", "ALLOW_REGISTER",
    "TLS_ENABLED", "HSTS_MAX_AGE", "TOKEN_TTL_MS",
  ];
  const out = {};
  for (const k of SAFE) out[k] = CONFIG[k];
  out.ICE_SERVERS = CONFIG.ICE_SERVERS;
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
  process.exit(0);
}

if (!(key in CONFIG)) {
  console.error(`配置里没有这个键：${key}`);
  process.exit(2);
}

const value = CONFIG[key];
process.stdout.write(typeof value === "object" ? JSON.stringify(value) : String(value));

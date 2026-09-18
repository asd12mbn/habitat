#!/usr/bin/env node
/**
 * 栖息地 · 数据库初始化
 *
 * 在服务器上、于应用根目录执行：
 *   node database/init.js
 *   node database/init.js --user alice --pass '你的密码'      # 顺带建个账号
 *
 * 做三件事：
 *   1. 建好数据目录（首次部署时可能不存在）；
 *   2. 建表（幂等，已存在则不动）；
 *   3. 可选：创建一个账号（库里一个用户都没有时特别有用 ——
 *      否则你得先打开注册页，而注册页需要 HTTPS 才能用加密）。
 *
 * ★ 关键设计：这里**直接复用应用的 src/store.js**，而不是自己再写一份建表 SQL。
 *   理由：两份 schema 一定会漂移，而且漂移的表现是「本地好好的，服务器上
 *   少一列 / 缺个索引」，往往要等某个功能报错才被发现。
 *   schema.sql 只作阅读用，真正建表永远由应用自己完成。
 *
 * 服务本身启动时也会建表，所以这个脚本**不是部署的必需步骤**。
 * 它存在的价值是：能先验证「库建得起来」，再启动服务；以及顺手建账号。
 */

const fs = require("fs");
const path = require("path");

const APP_DIR = path.join(__dirname, "..");

/* ---------- 先加载 .env，让 store.js 读到与线上一致的 DB_PATH ---------- */
(function loadEnv() {
  const envPath = path.join(APP_DIR, ".env");
  let content;
  try {
    content = fs.readFileSync(envPath, "utf8");
  } catch {
    return; // 没有 .env 就用默认值（data/habitat.db）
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
    /* 与 server.js 同样的优先级规则：已存在的环境变量优先，.env 只补空缺 */
    if (process.env[key] === undefined) process.env[key] = unquote(line.slice(eq + 1));
  }
})();

/* ---------- 解析 --user / --pass ---------- */
function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
}
const wantUser = argValue("--user");
const wantPass = argValue("--pass");

if (wantUser && !wantPass) {
  console.error("给了 --user 但没给 --pass。密码不写在命令行里也可以：\n" +
    "  node database/init.js --user alice --pass 'xxxx'");
  process.exit(1);
}

(async () => {
  const CONFIG = require(path.join(APP_DIR, "src", "config"));

  console.log("═══ 栖息地 · 数据库初始化 ═══\n");
  console.log(`  数据文件 : ${CONFIG.DB_PATH}`);
  console.log(`  运行环境 : ${CONFIG.NODE_ENV}`);

  /* 目录可能是首次创建；store.js 自己也会 mkdirSync，这里提前做是为了
     能在报错时给出更清楚的位置信息。 */
  fs.mkdirSync(path.dirname(CONFIG.DB_PATH), { recursive: true });

  /* 这一行就会建表（store.js 顶层执行 CREATE TABLE IF NOT EXISTS）。
     抛错通常意味着 better-sqlite3 没编译好 —— 见下面的提示。 */
  let store;
  try {
    store = require(path.join(APP_DIR, "src", "store"));
  } catch (error) {
    console.error(`\n✗ 打不开数据库：${error.message}\n`);
    if (/bindings|prebuild|\.node/i.test(String(error.message))) {
      console.error("  这看起来是 better-sqlite3 原生模块没装好。它是编译产物，");
      console.error("  Windows 上编译的在 Linux 跑不起来 —— 必须在服务器上重新装：\n");
      console.error("    cd " + APP_DIR + " && npm install --omit=dev\n");
    }
    process.exit(1);
  }

  const info = store.debug();
  console.log(`  用户数   : ${info.users}`);
  console.log(`  会话数   : ${info.sessions}`);
  console.log("\n✓ 表结构就绪\n");

  if (wantUser) {
    const existing = store.getUserList().find((u) => u.username === wantUser);
    if (existing) {
      console.log(`用户「${wantUser}」已存在，未改动。`);
    } else {
      const result = store.register(wantUser, wantPass, wantUser);
      if (!result.ok) {
        console.error(`✗ 创建失败：${result.reason}`);
        process.exit(1);
      }
      console.log(`✓ 已创建账号「${wantUser}」（密码为 bcrypt 哈希存储）`);
    }
  } else {
    const users = store.getUserList();
    if (users.length === 0) {
      console.log("提示：库里还没有任何账号。可以现在建一个，省得回头上网页注册：");
      console.log("  node database/init.js --user alice --pass '你的密码'\n");
    } else {
      console.log(`现有账号：${users.map((u) => u.username).join(", ")}\n`);
    }
  }

  /* 让 WAL 落盘，避免留下 -wal 文件让备份脚本误判 */
  try { store.db.pragma("wal_checkpoint(TRUNCATE)"); } catch { /* 非致命 */ }
  process.exit(0);
})();

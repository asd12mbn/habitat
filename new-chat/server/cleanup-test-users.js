/**
 * 清理数据库中的测试账号残留。
 *
 * 为什么需要这个脚本：
 *   端到端测试（test-relay.js / demo-chat.js / 各种一次性探针）会往正式库里
 *   注册大量临时账号 —— t_a_xxx、calltest_a（甲方）、limit_probe（限流探针）等。
 *   它们会出现在每个人的好友列表里，登录进去看到的全是「甲方」「测试甲」这类
 *   毫无意义的条目，而且长名称还会撑坏列表排版。
 *
 * 用法：
 *   node cleanup-test-users.js            # 预览将被删除的账号（不改动）
 *   node cleanup-test-users.js --apply    # 真正删除
 *   node cleanup-test-users.js --apply --db=./data/other.db
 *   node cleanup-test-users.js --apply --keep=alice,bob
 */

const CONFIG = require("./src/config");

/* 先定义、后导出 —— 让 verify-test-infra.js 能拿它当唯一真源，
   去校验「新套件注册的账号名是否可被本脚本识别」。
   否则规则写在两处，迟早对不上。 */
const TEST_PATTERNS = [
  /* 所有 verify-*.js 套件**统一**用这个前缀。
     新增套件请照抄，别再自造名字 —— 之前 status_sync_* / prefs_feat_*
     就是没进这张表，跑崩一次就永久留在库里，出现在每个人的好友列表上。 */
  /^verify_[a-z0-9_]+$/i,
  /^t_[a-z]_[a-z0-9]+$/i,      // test-relay.js 的成对账号 t_a_6gr0tp / t_b_6gr0tp（含弱密码探针 t_w_*）
  /^calltest_[ab]$/i,          // 通话测试 calltest_a（甲方）/ calltest_b（乙方）
  /^limit_probe\d*$/i,         // 限流探针
  /^bcrypt_probe$/i,           // 哈希探针
  /^wsdbg_[a-z0-9]+$/i,        // WebSocket 调试账号
  /^demo_(alice|bob)_[a-z0-9]+$/i, // demo-chat.js 的演示账号
  /^probe_/i,                  // 其余一次性探针
  /^smoke_/i,                  // 冒烟测试
];

module.exports = { TEST_PATTERNS };

if (require.main === module) {

  const args = process.argv.slice(2);
  const APPLY = args.includes("--apply");
  const dbArg = args.find((a) => a.startsWith("--db="));
  const keepArg = args.find((a) => a.startsWith("--keep="));

  const DB_PATH = dbArg ? dbArg.slice(5) : CONFIG.DB_PATH;
  const KEEP = new Set(
    (keepArg ? keepArg.slice(7) : "").split(",").map((s) => s.trim()).filter(Boolean)
  );

  const isTestAccount = (username) =>
    !KEEP.has(username) && TEST_PATTERNS.some((re) => re.test(username));

  const Database = require("better-sqlite3");
  const fs = require("fs");

  if (!fs.existsSync(DB_PATH)) {
    console.error(`找不到数据库：${DB_PATH}`);
    process.exit(1);
  }

  const db = new Database(DB_PATH);
  db.pragma("foreign_keys = ON");

  const all = db.prepare("SELECT id, username, displayName, createdAt FROM users ORDER BY createdAt").all();
  const victims = all.filter((u) => isTestAccount(u.username));

  console.log(`\n数据库：${DB_PATH}`);
  console.log(`用户总数：${all.length}`);
  console.log(`匹配到测试账号：${victims.length}\n`);

  if (victims.length) {
    const byReason = {};
    for (const v of victims) {
      const reason = TEST_PATTERNS.find((re) => re.test(v.username))?.source || "?";
      byReason[reason] = (byReason[reason] || 0) + 1;
    }
    for (const u of victims.slice(0, 40)) {
      console.log(`  - ${u.username.padEnd(22)} ${u.displayName || ""}`);
    }
    if (victims.length > 40) console.log(`  … 其余 ${victims.length - 40} 个`);

    console.log("\n  命中规则统计：");
    for (const [re, n] of Object.entries(byReason)) console.log(`    ${n.toString().padStart(3)} 个  /${re}/`);
  }

  /* 保留账号（供人工登录体验） */
  const survivors = all.filter((u) => !isTestAccount(u.username));
  console.log("\n  将保留的账号：");
  for (const u of survivors) console.log(`    ${u.username.padEnd(22)} ${u.displayName || ""}`);

  if (!victims.length) {
    console.log("\n没有需要清理的账号。\n");
    process.exit(0);
  }

  if (!APPLY) {
    console.log(`\n这是预览模式，未做任何改动。确认无误后加 --apply 执行删除：`);
    console.log(`  node cleanup-test-users.js --apply${dbArg ? " " + dbArg : ""}\n`);
    process.exit(0);
  }

  /* sessions 表有 ON DELETE CASCADE，删用户会一并清掉其会话 */
  const del = db.prepare("DELETE FROM users WHERE id = ?");
  const tx = db.transaction((rows) => {
    for (const r of rows) del.run(r.id);
  });
  tx(victims);

  console.log(`\n✓ 已删除 ${victims.length} 个测试账号（其会话令牌一并级联清除）`);
  console.log(`  剩余账号：${db.prepare("SELECT COUNT(*) c FROM users").get().c} 个\n`);
  db.close();
}

/**
 * 为浏览器体验预建两个账号
 * 用法：BASE=http://127.0.0.1:3060 node prep-accounts.js
 */
const BASE = (process.env.BASE || "http://127.0.0.1:3060").replace(/\/$/, "");

const ACCOUNTS = [
  { username: "alice", password: "chat123456", displayName: "爱丽丝" },
  { username: "bob", password: "chat123456", displayName: "鲍勃" },
];

async function post(path, body) {
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

(async () => {
  console.log("\n为浏览器体验准备账号…\n");
  for (const acc of ACCOUNTS) {
    const reg = await post("/api/auth/register", acc);
    if (reg.status === 201) {
      console.log(`  ✓ 已创建  ${acc.username}  (${acc.displayName})`);
    } else if (reg.status === 409) {
      console.log(`  · 已存在  ${acc.username}  (${acc.displayName})`);
    } else {
      console.log(`  ✗ 失败    ${acc.username}  —— ${reg.data.error || reg.status}`);
    }
  }
  console.log("\n两个账号的密码都是：chat123456\n");
  process.exit(0);
})().catch((e) => { console.error("\n✗ " + e.message + "\n"); process.exit(1); });

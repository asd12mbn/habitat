/**
 * 为浏览器体验预建两个账号
 * 用法：node prep-accounts.js
 *       BASE=http://127.0.0.1:3101 node prep-accounts.js   # 手动指定地址
 */
const { resolveTarget } = require("./lib-resolve-target");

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

let BASE = "";

(async () => {
  /* 地址自动探测：别再写死端口了（历史上这里写的是 3060，
     而服务实际跑在 3101，结果脚本报「连接被拒绝」）。
     lib-resolve-target 会用 /healthz 探针确认确实是本项目服务。 */
  const target = await resolveTarget();
  BASE = target.base.replace(/\/$/, "");

  console.log(`\n为浏览器体验准备账号…\n目标：${BASE}  (来源: ${target.source})\n`);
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

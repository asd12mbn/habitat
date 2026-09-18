/**
 * 局域网连通性验证：确认两台机器（或两个浏览器）通过局域网 IP
 * 都能建立 WebSocket 连接，并且双方互相看到「在线」。
 *
 * 这正是用户反馈「同一个局域网也做不到实时对话、显示当前离线」的场景。
 *
 * 用法：
 *   HOST=10.16.89.12 PORT=3090 node verify-lan.js
 *   node verify-lan.js                     # 默认自动探测本机局域网 IP
 */
const os = require("os");
const WebSocket = require("ws");

const PORT = process.env.PORT || 3090;
const HOST = process.env.HOST || (() => {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === "IPv4" && !a.internal && !/^192\.168\.(21|222)\./.test(a.address)) return a.address;
    }
  }
  return "127.0.0.1";
})();

const LAN = `http://${HOST}:${PORT}`;
const WS = `ws://${HOST}:${PORT}/relay`;

let pass = 0, fail = 0;
const check = (n, ok, d) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${n}${d ? "  " + d : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${n}${d ? "  " + d : ""}`); fail++; }
};

const login = async (username, password) => {
  const res = await fetch(`${LAN}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return res.json();
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(`\n═══ 局域网连通性验证 ═══`);
console.log(`目标：${LAN}\n`);

(async () => {
  console.log("1. 通过局域网地址登录");
  const a = await login("alice", "chat123456");
  const b = await login("bob", "chat123456");
  check("alice 登录成功", !!a.token, a.error || "");
  check("bob 登录成功", !!b.token, b.error || "");
  if (!a.token || !b.token) {
    console.log("\n（账号不存在？先运行：node prep-accounts.js）\n");
    process.exit(1);
  }

  console.log("\n2. 服务端下发的 wsUrl 指向局域网地址（而非 localhost）");
  check("wsUrl 不含 localhost", !/localhost|127\.0\.0\.1/.test(a.wsUrl), a.wsUrl);
  check("wsUrl 主机与访问地址一致", a.wsUrl.includes(HOST), a.wsUrl);

  console.log("\n3. 两个客户端各自建立 WebSocket");
  const wsA = new WebSocket(`${WS}?token=${encodeURIComponent(a.token)}`);
  const seenA = [], seenB = [];
  wsA.on("message", (m) => seenA.push(JSON.parse(m.toString())));
  await new Promise((res, rej) => { wsA.on("open", res); wsA.on("error", rej); });
  check("alice 的 WebSocket 已连通", wsA.readyState === WebSocket.OPEN, WS);

  const wsB = new WebSocket(`${WS}?token=${encodeURIComponent(b.token)}`);
  wsB.on("message", (m) => seenB.push(JSON.parse(m.toString())));
  await new Promise((res, rej) => { wsB.on("open", res); wsB.on("error", rej); });
  check("bob 的 WebSocket 已连通", wsB.readyState === WebSocket.OPEN, "");

  console.log("\n4. presence 广播：bob 上线后，alice 应收到通知");
  await sleep(400);
  const presenceAtA = seenA.filter((m) => m.type === "presence");
  check("alice 收到 bob 的上线广播",
    presenceAtA.some((p) => p.online === true),
    presenceAtA.map((p) => `${p.userId.slice(0, 8)}=${p.online}`).join(", ") || "无");

  console.log("\n5. hello 名单：后续连接者能看到先到者在线的");
  const helloB = seenB.find((m) => m.type === "hello");
  check("bob 的 hello 里包含在线的 alice",
    !!helloB && helloB.onlineUsers.includes(a.user.id),
    helloB ? `onlineUsers=${helloB.onlineUsers.length} 个` : "无 hello");

  console.log("\n6. 实时消息投递");
  wsA.send(JSON.stringify({ type: "message", to: b.user.id, payload: { ct: "dGVzdA==", iv: "aXY=" } }));
  await sleep(400);
  check("bob 实时收到 alice 的密文消息",
    seenB.some((m) => m.type === "message"), "");

  console.log("\n7. 断线后 presence 下线广播");
  wsB.close();
  await sleep(500);
  const downAtA = seenA.filter((m) => m.type === "presence" && m.online === false);
  check("alice 收到 bob 的下线广播", downAtA.length > 0, "");

  wsA.close();
  await sleep(200);

  console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══`);
  if (fail === 0) {
    console.log(`\n  局域网可用。其他设备访问：${LAN}`);
    console.log(`  （若仍不通，请检查防火墙是否放行 ${PORT} 端口）\n`);
  }
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error("\n验证异常:", e.message);
  console.log(`\n  提示：如果连不上 ${LAN}，说明服务端没有绑定到局域网网卡。`);
  console.log(`  请用 HOST=0.0.0.0 启动服务端后重试。\n`);
  process.exit(1);
});

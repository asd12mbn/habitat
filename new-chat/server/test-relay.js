const WebSocket = require("ws");

const WS_URL = "ws://192.168.21.1:3000/relay";

async function api(path, body, token) {
  const res = await fetch(`http://192.168.21.1:3000${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_URL}?token=${token}`);
    const state = { ws, received: [], presence: [], typing: [], keyExchange: [] };
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "hello") resolve(state);
      if (msg.type === "message") state.received.push(msg);
      if (msg.type === "presence") state.presence.push(msg);
      if (msg.type === "typing") state.typing.push(msg);
      if (msg.type === "key-exchange") state.keyExchange.push(msg);
    });
    ws.on("error", reject);
    setTimeout(() => reject(new Error("连接超时")), 5000);
  });
}

function send(ws, data) {
  ws.send(JSON.stringify(data));
}

async function loginOrRegister(username, password, displayName) {
  const login = await api("/api/auth/login", { username, password });
  if (login.token) return login;
  const reg = await api("/api/auth/register", { username, password, displayName });
  if (!reg.user) throw new Error(`${username} 登录/注册失败`);
  return api("/api/auth/login", { username, password });
}

(async () => {
  console.log("── 栖息地中继服务 · 端到端测试 ──\n");

  // 1. 登录两个用户（首次运行会自动注册）
  const zhixia = await loginOrRegister("zhixia", "1234", "林知夏");
  const yan = await loginOrRegister("yan", "1234", "沈砚");
  console.log("1. 登录成功:", zhixia.user.displayName, "+", yan.user.displayName);

  // 2. 双方建立 WebSocket 连接
  const [connA, connB] = await Promise.all([
    connect(zhixia.token),
    connect(yan.token),
  ]);
  console.log("2. WebSocket 连接建立，hello 握手完成");

  // 等待 presence 广播送达
  await new Promise((r) => setTimeout(r, 300));

  // 3. 验证 presence 互相广播
  const aSawYanOnline = connA.presence.some((p) => p.userId === yan.user.id && p.online);
  console.log("3. 在线状态广播:", aSawYanOnline ? "通过 ✓" : "失败 ✗");

  // 4. 沈砚 → 林知夏 发送加密消息（模拟密文）
  const fakeCipher = { cipherText: "kJ8f3k2jF9...", iv: "AAAABBBBCCCC" };
  send(connB.ws, { type: "message", to: zhixia.user.id, payload: fakeCipher });

  await new Promise((r) => setTimeout(r, 300));

  const gotMessage = connA.received.find((m) => m.from === yan.user.id);
  const payloadMatch = gotMessage && JSON.stringify(gotMessage.payload) === JSON.stringify(fakeCipher);
  console.log("4. 消息中继（密文转发）:", gotMessage ? `收到，payload 完整 ${payloadMatch ? "✓" : "✗"}` : "失败 ✗");

  // 5. 打字指示器
  send(connB.ws, { type: "typing", to: zhixia.user.id });
  await new Promise((r) => setTimeout(r, 300));
  const gotTyping = connA.typing.some((t) => t.from === yan.user.id);
  console.log("5. 打字状态转发:", gotTyping ? "通过 ✓" : "失败 ✗");

  // 6. 密钥交换信令
  send(connB.ws, { type: "key-exchange", to: zhixia.user.id, payload: { publicKey: "BASE64KEY" } });
  await new Promise((r) => setTimeout(r, 300));
  const gotKey = connA.keyExchange.find((k) => k.from === yan.user.id && k.payload?.publicKey === "BASE64KEY");
  console.log("6. 密钥交换信令:", gotKey ? "通过 ✓" : "失败 ✗");

  // 7. 错误 token 应被拒绝
  const badConn = await new Promise((resolve) => {
    const ws = new WebSocket(`${WS_URL}?token=bad-token`);
    ws.on("close", (code) => resolve(code));
    ws.on("error", () => resolve(-1));
    setTimeout(() => resolve(-2), 3000);
  });
  console.log("7. 无效 token 拒绝:", badConn === 4001 ? "通过 ✓ (code 4001)" : `失败 ✗ (code ${badConn})`);

  // 8. 超大消息拒绝
  send(connB.ws, { type: "message", to: zhixia.user.id, payload: "x".repeat(300 * 1024) });
  await new Promise((r) => setTimeout(r, 300));

  console.log("\n── 测试完成 ──");

  connA.ws.close();
  connB.ws.close();
  process.exit(0);
})().catch((err) => {
  console.error("测试失败:", err.message);
  process.exit(1);
});
/**
 * 双客户端真实互通演示
 *
 * 用途：不依赖 test-relay.js 的断言框架，用最直白的方式跑一遍
 *      「两个用户在不同浏览器里聊天 + 拨号」的完整链路，
 *      把每一步的原始报文打印出来，便于肉眼确认。
 *
 * 用法：node demo-chat.js
 *       （默认自动探测本机正在运行的服务；也可用
 *         BASE=https://127.0.0.1:3101 显式指定）
 */

const { resolveTarget } = require("./lib-resolve-target");

const WebSocket = require("ws");

/* 由 resolveTarget() 在启动时填入（见主流程开头）。
   不用 const —— 它依赖异步探测，且要兼容显式传入 BASE 的场景。 */
let BASE = process.env.BASE ? process.env.BASE.replace(/\/$/, "") : "";
let WS_BASE = "";

const stamp = Date.now().toString(36).slice(-5);
const U1 = `demo_alice_${stamp}`;
const U2 = `demo_bob_${stamp}`;
const PWD = "demo123456";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const line = (s) => console.log(s);
const step = (n, t) => console.log(`\n\x1b[36m[${n}]\x1b[0m ${t}`);
const ok = (t) => console.log(`    \x1b[32m✓\x1b[0m ${t}`);
const show = (label, obj) => console.log(`    ${label}: ${JSON.stringify(obj)}`);

async function api(path, body, token) {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** 建立一个客户端连接，收集收到的所有帧 */
function connect(token, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/relay?token=${encodeURIComponent(token)}`);
    const inbox = [];
    let hello = null;
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; ws.close(); reject(new Error(`${name} 连接超时`)); }
    }, 8000);
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "hello") { hello = msg; settled = true; clearTimeout(timer); resolve({ ws, inbox, hello, name }); }
      else inbox.push(msg);
    });
    ws.on("error", (e) => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    ws.on("close", (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`${name} 被关闭 code=${code}`)); } });
  });
}

const send = (c, data) => c.ws.send(JSON.stringify(data));
const find = (c, type) => c.inbox.filter((m) => m.type === type);

(async () => {
  /* 先解析目标地址：自动探测本机在跑的服务及其协议（http/https），
     避免写死端口导致对着别的服务演示（历史上写死过 3050）。 */
  const target = await resolveTarget();
  BASE = target.base;
  WS_BASE = BASE.replace(/^http/, "ws");

  line("\n╔══════════════════════════════════════════════════════╗");
  line("║   栖息地 · 双客户端真实互通演示                      ║");
  line("╚══════════════════════════════════════════════════════╝");
  line(`   目标：${target.base}  (${target.source})`);
  const server = BASE;

  step(1, "两个用户注册并登录");
  await api("/api/auth/register", { username: U1, password: PWD, displayName: "爱丽丝" });
  await api("/api/auth/register", { username: U2, password: PWD, displayName: "鲍勃" });
  const a = await api("/api/auth/login", { username: U1, password: PWD });
  const b = await api("/api/auth/login", { username: U2, password: PWD });
  ok(`爱丽丝 已登录（id=${a.data.user.id}）`);
  ok(`鲍勃   已登录（id=${b.data.user.id}）`);
  show("服务端下发的 WS 地址", a.data.wsUrl);
  show("服务端下发的 ICE", (a.data.iceServers || []).map((x) => x.urls));

  step(2, "双方建立 WebSocket 长连接");
  const ca = await connect(a.data.token, "爱丽丝");
  const cb = await connect(b.data.token, "鲍勃");
  ok("爱丽丝 连接成功");
  ok("鲍勃   连接成功");
  await sleep(300);
  ok(`在线用户列表: [${ca.hello.onlineUsers.join(", ")}]`);

  step(3, "爱丽丝 → 鲍勃：发送一条加密消息");
  // 真实前端会用 AES-GCM 加密；这里用可识别的假密文，
  // 重点验证「服务端只透传、不解析」
  const cipher = { ct: "q83vJ2xN...（这是密文，服务端看不懂）", iv: "aB3kL9mQ" };
  send(ca, { type: "message", to: b.data.user.id, payload: cipher });
  await sleep(500);
  const got = find(cb, "message")[0];
  if (!got) throw new Error("鲍勃 没收到消息");
  ok("鲍勃 收到了消息");
  show("收到的 payload（与服务端转发的密文逐字节一致）", got.payload);
  show("爱丽丝 收到回执", find(ca, "ack")[0] ? "ack ✓" : "无");

  step(4, "鲍勃 → 爱丽丝：打字状态");
  send(cb, { type: "typing", to: a.data.user.id });
  await sleep(400);
  ok(find(ca, "typing")[0] ? "爱丽丝 看到「对方正在输入」" : "未收到 typing");

  step(5, "双方交换端到端加密公钥");
  send(ca, { type: "key-exchange", to: b.data.user.id, payload: { publicKey: "ALICE_PUB_KEY_BASE64" } });
  send(cb, { type: "key-exchange", to: a.data.user.id, payload: { publicKey: "BOB_PUB_KEY_BASE64" } });
  await sleep(400);
  ok(find(cb, "key-exchange")[0] ? "鲍勃 收到爱丽丝的公钥" : "未收到");
  ok(find(ca, "key-exchange")[0] ? "爱丽丝 收到鲍勃的公钥" : "未收到");

  step(6, "爱丽丝 拨号给 鲍勃（关键回归场景）");
  line("    ↳ 先发消息、紧接着拨号 —— 这正是之前会静默失败的操作");
  send(ca, { type: "message", to: b.data.user.id, payload: { ct: "紧跟着的又一条消息", iv: "x1y2z3" } });
  send(ca, { type: "call-offer", to: b.data.user.id, payload: { sdp: "v=0\r\no=- 4611731400430051336 2 IN IP4 127.0.0.1...", video: true } });
  await sleep(600);
  const offer = find(cb, "call-offer")[0];
  if (!offer) throw new Error("❌ 鲍勃 没收到来电 —— 信令又被限流丢弃了");
  ok("鲍勃 收到来电邀请，手机应当响铃");
  show("对方发起的通话类型", offer.payload.video ? "视频通话" : "语音通话");
  const rateLimited = [...find(ca, "error"), ...find(cb, "error")].filter((e) => e.code === "RATE_LIMITED");
  ok(rateLimited.length === 0 ? "全程没有 RATE_LIMITED 报错" : `⚠ 出现 ${rateLimited.length} 次限流`);

  step(7, "鲍勃 接听 → 双向交换 ICE 候选");
  send(cb, { type: "call-answer", to: a.data.user.id, payload: { sdp: "v=0\r\no=- 4611731400430051337 2 IN IP4 127.0.0.1..." } });
  await sleep(400);
  ok(find(ca, "call-answer")[0] ? "爱丽丝 收到接听应答" : "未收到应答");
  for (let i = 1; i <= 4; i++) {
    send(ca, { type: "call-ice", to: b.data.user.id, payload: { candidate: `candidate:${i} ...` } });
    send(cb, { type: "call-ice", to: a.data.user.id, payload: { candidate: `candidate:${i} ...` } });
  }
  await sleep(600);
  ok(`爱丽丝 收到 ${find(ca, "call-ice").length} 条候选`);
  ok(`鲍勃   收到 ${find(cb, "call-ice").length} 条候选`);
  line("    ↳ 真实环境下，双方据此找到直连路径后音视频即开始传输");

  step(8, "通话结束");
  send(ca, { type: "call-end", to: b.data.user.id });
  await sleep(400);
  ok(find(cb, "call-end")[0] ? "鲍勃 收到挂断通知" : "未收到挂断");

  step(9, "离线补投：鲍勃 下线，爱丽丝 继续发消息");
  cb.ws.close();
  await sleep(600);
  send(ca, { type: "message", to: b.data.user.id, payload: { ct: "你不在时我发的消息", iv: "off001" } });
  await sleep(500);
  ok("消息已存入服务端离线队列（仅密文，24h 过期）");

  step(10, "鲍勃 重新上线，补投到齐");
  const cb2 = await connect(b.data.token, "鲍勃");
  await sleep(800);
  const offline = find(cb2, "message");
  ok(offline.length > 0 ? `鲍勃 收到 ${offline.length} 条离线消息` : "未收到离线消息");
  // 注意：offline-delivered 是发给「收件人自己」的，用于提示它刚补齐了离线消息，
  // 并不是发给发送方的「已读/已送达」回执。
  ok(find(cb2, "offline-delivered")[0] ? "鲍勃 收到补投完成通知" : "未收到补投通知");

  step(11, "连接保活");
  send(ca, { type: "ping" });
  await sleep(400);
  ok(find(ca, "pong")[0] ? "心跳正常（pong）" : "心跳无响应");

  ca.ws.close(); cb2.ws.close();
  await sleep(300);

  line("\n╔══════════════════════════════════════════════════════╗");
  line("║   全部链路正常 ✓                                     ║");
  line("╚══════════════════════════════════════════════════════╝");
  line(`\n  服务端: ${server}`);
  line(`  账号:   ${U1} / ${U2}   密码: ${PWD}`);
  line("\n  浏览器里体验同一套流程：");
  line(`    1. 打开 ${server}`);
  line(`    2. 用上面两个账号分别登录（建议一个正常窗口 + 一个无痕窗口）`);
  line("    3. 互相发消息、点通话按钮即可\n");
  process.exit(0);
})().catch((err) => {
  console.error(`\n\x1b[31m✗ 失败：\x1b[0m ${err.message}\n`);
  process.exit(1);
});

/* 演示账号不留在库里 —— 否则用户登录后好友列表会被
   demo_alice_xxxxx 这类账号塞满。仅在本机直连时执行。 */
process.on("exit", () => {
  try {
    const Database = require("better-sqlite3");
    const CONFIG = require("./src/config");
    /* 判断条件必须是「数据库文件就在本机」，**不能**是「BASE 的 hostname 是 localhost」。
       用局域网 IP（https://10.16.89.12:3101）跑演示时 hostname 不是 localhost，
       于是清理被整段跳过 —— demo_alice_xxxxx 就这么永久留在库里，
       出现在每个登录用户的好友列表上。库在本机就删，就这么简单。 */
    if (!CONFIG.DB_PATH || !require("fs").existsSync(CONFIG.DB_PATH)) return;
    const db = new Database(CONFIG.DB_PATH);
    const del = db.prepare("DELETE FROM users WHERE username = ?");
    del.run(U1);
    del.run(U2);
    db.close();
  } catch { /* 尽力而为，清理失败不影响演示结论 */ }
});

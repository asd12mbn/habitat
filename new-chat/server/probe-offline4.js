/**
 * 验证「/api/users 拿不到好友列表时，离线消息被写到孤立的 serverId 键上」。
 *
 * 为什么这是「有提示没消息」最可能的真凶：
 *   · ecdhSecrets（会话密钥）**只存在内存里**，刷新页面即清空；
 *   · 刷新后发送方第一条消息没有密钥 → 只发出 key-exchange 信令；
 *   · 若收方此时离线 → 那个 key-exchange 进离线队列；
 *   · 收方上线 → 服务端投递 key-exchange + offline-delivered(count=1)
 *     → 界面弹「已收到 1 条离线消息」，但那 1 条是公钥，不是消息。
 *
 * 本探针同时验证**落库键**这条独立风险：
 *   friends 为空（/api/users 失败）时 onMessage 会把消息写到 serverId 键上，
 *   而那个键不对应任何好友 → 界面永远渲染不出来，且会话没有 serverId 字段
 *   → rekeyConversationsByServerId 也救不回来。
 *
 * 用法：BASE=http://127.0.0.1:3221 node probe-offline4.js
 */
const WebSocket = require("ws");
const nc = require("crypto").webcrypto;
const subtle = nc.subtle;
const b64e = (b) => Buffer.from(b).toString("base64");
const b64d = (s) => Buffer.from(s, "base64");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BASE = process.env.BASE || "http://127.0.0.1:3221";
const WS_BASE = BASE.replace(/^http/, "ws");

let pass = 0, fail = 0;
const check = (label, ok, detail = "") => {
  if (ok) { pass++; console.log(`   \x1b[32m✓\x1b[0m ${label}${detail ? "  " + detail : ""}`); }
  else { fail++; console.log(`   \x1b[31m✗\x1b[0m ${label}${detail ? "  " + detail : ""}`); }
};

const post = async (p, b, t) => {
  const r = await fetch(BASE + p, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(t ? { Authorization: "Bearer " + t } : {}) },
    body: JSON.stringify(b || {}),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const get = async (p, t) => {
  const r = await fetch(BASE + p, { headers: t ? { Authorization: "Bearer " + t } : {} });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
async function ensureAccount(u, p, d) {
  let r = await post("/api/auth/login", { username: u, password: p });
  if (r.data.token) return r.data;
  await post("/api/auth/register", { username: u, password: p, displayName: d });
  r = await post("/api/auth/login", { username: u, password: p });
  if (!r.data.token) throw new Error("登录失败 " + u);
  return r.data;
}
async function makeFriends(u1, u2) {
  let list = await get("/api/users", u1.token);
  if ((list.data.users || []).some((u) => u.id === u2.user.id)) return true;
  await post("/api/friends/requests", { query: u2.user.username }, u1.token);
  const reqs = await get("/api/friends/requests", u2.token);
  const mine = (reqs.data.incoming || []).find((r) => r.id === u1.user.id);
  if (!mine) return false;
  await post(`/api/friends/requests/${mine.id}/accept`, {}, u2.token);
  const after = await get("/api/users", u1.token);
  return (after.data.users || []).some((u) => u.id === u2.user.id);
}
const mkId = async () => {
  const p = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  return { priv: p.privateKey, pubRaw: b64e(await subtle.exportKey("raw", p.publicKey)) };
};

/** 照搬 app.js 的收消息处理；friendsLoaded=false 模拟 /api/users 失败 */
class R {
  constructor(id) {
    this.my = id; this.secret = null; this.peerPub = null; this.replySent = false;
    this.stored = []; this.toast = null; this.friends = null;
    this.pendingOutbound = [];      // 内存待发队列
    this.friendsReady = Promise.resolve();
  }
  async ensureMy() { if (!this.my) this.my = await mkId(); return this.my; }
  async derive(pub) {
    const mine = await this.ensureMy();
    const pk = await subtle.importKey("raw", b64d(pub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    this.secret = await subtle.deriveKey({ name: "ECDH", public: pk }, mine.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  /** app.js:6107-6147 */
  async onMessage(env) {
    if (!this.friends || !this.friends.length) await this.friendsReady;
    const friend = (this.friends || []).find((f) => f.serverId === env.from);
    const key = friend ? friend.id : env.from;          // ← friends 空 → serverId
    let text;
    try {
      let s = this.secret;
      if (!s && env.payload?.spk) { await this.derive(env.payload.spk); s = this.secret; }
      if (!s) throw new Error("no-key");
      text = new TextDecoder().decode(await subtle.decrypt(
        { name: "AES-GCM", iv: new Uint8Array(b64d(env.payload.iv)) }, s, b64d(env.payload.ct)));
    } catch { text = "[收到一条加密消息，当前设备无法解密]"; }
    /* appendIncoming 建档 + rememberConversationOwner。
       ⚠️⚠️ 这里必须**照搬修复后**的真实逻辑（app.js:2920 rememberConversationOwner）：
       认不出这个人（friends 为空）时，**仍要把 serverId 记下来** ——
       哪怕键本身就是那个 serverId。
       旧版这个桩件在 friend 不存在时什么都不写（`if (friend?.serverId)`），
       而真实实现早就补上了「键本身是 UUID 也记 serverId」这一支；
       于是桩件报出「会话没有 serverId 字段 → 救不回来」，
       其实**真人代码能救回来** —— 桩件比实现笨，凭空造出一个已修的失败。
       （见 PITFALLS E14：桩件要模仿真实实现的「不聪明」，但绝不能比它更笨。） */
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const conv = this.stored.find((c) => c.key === key)
      || (this.stored.push({ key, serverId: undefined, msgs: [] }), this.stored[this.stored.length - 1]);
    if (friend?.serverId) conv.serverId = friend.serverId;                     // 认得出人
    else if (UUID_RE.test(key) && conv.serverId !== key) conv.serverId = key;  // ★ 键本身就是 serverId，也记下来
    conv.msgs.push(text);
  }
  async connect(token, { usersFails = false, friendsDelayMs = 0 } = {}) {
    this.friendsReady = (async () => {
      await sleep(friendsDelayMs);
      if (usersFails) { this.friends = []; return this.friends; }     // 模拟 .catch(() => friends = [])
      const l = await get("/api/users", token);
      this.friends = (l.data.users || []).map((u) => ({ id: u.username, serverId: u.id }));
      return this.friends;
    })();
    const t = await post("/api/ws-ticket", {}, token);
    return new Promise((res, rej) => {
      const ws = new WebSocket(`${WS_BASE}/relay?ticket=${encodeURIComponent(t.data.ticket)}`);
      const timer = setTimeout(() => rej(new Error("超时")), 8000);
      ws.on("message", async (raw) => {
        const e = JSON.parse(raw.toString());
        if (e.type === "hello") { clearTimeout(timer); this.ws = ws; this.user = e.user; res(e); return; }
        if (e.type === "message") { await this.onMessage(e); return; }
        if (e.type === "offline-delivered") { this.toast = e.count; return; }
        if (e.type === "key-exchange") {
          const p = e.payload || {};
          if (!p.publicKey) {
            if (p.needKey) { const m = await this.ensureMy(); ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: m.pubRaw } })); }
            await this.flush();
            return;
          }
          const isNew = this.peerPub !== p.publicKey;
          this.peerPub = p.publicKey;
          await this.derive(p.publicKey);
          if ((isNew || p.needKey) && !this.replySent) {
            this.replySent = true;
            const m = await this.ensureMy();
            ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: m.pubRaw } }));
          }
          await this.flush();
        }
      });
      ws.on("error", (e) => { clearTimeout(timer); rej(e); });
    });
  }
  async flush() {
    if (!this.pendingOutbound.length || !this.secret) return;
    const q = this.pendingOutbound.splice(0);
    for (const it of q) { await this.send(it.to, it.text); await sleep(250); }
  }
  /** app.js:2417 sendRemoteText */
  async sendRemote(to, text) {
    if (!this.secret) {
      this.pendingOutbound.push({ to, text });        // ★ 纯内存
      const m = await this.ensureMy();
      this.ws.send(JSON.stringify({ type: "key-exchange", to, payload: { publicKey: m.pubRaw, needKey: true } }));
      return false;
    }
    await this.send(to, text);
    return true;
  }
  async send(to, text) {
    const iv = nc.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, this.secret, new TextEncoder().encode(text));
    this.ws.send(JSON.stringify({ type: "message", to, id: "q" + Date.now() + Math.floor(Math.random() * 1e4), payload: { iv: b64e(iv), ct: b64e(ct), spk: this.my.pubRaw } }));
  }
}

(async () => {
  console.log("\n═══ 有提示没消息 · 两个独立成因 ═══\n");

  const A = await ensureAccount("pr4_a", "chat123456", "甲");
  const B = await ensureAccount("pr4_b", "chat123456", "乙");
  check("甲/乙 互为好友", await makeFriends(A, B));

  /* ══ 成因 1：刷新后发送方没有会话密钥 → 只发 key-exchange ══ */
  console.log("\n【成因 1】发送方刷新页面（会话密钥没了）→ 收方离线 → 只发出公钥");
  const aFresh = new R(null);              // ★ 全新身份 + 无任何会话密钥 = 刚刷新
  await aFresh.connect(A.token);
  await aFresh.ensureMy();
  check("发送方手上确实没有会话密钥", !aFresh.secret);

  const bOff = new R(await mkId());
  await bOff.connect(B.token);
  bOff.ws.close();                          // 乙离线
  await sleep(500);

  const r1 = await aFresh.sendRemote(B.user.id, "刷新后发的第一条");
  check("发送方走的是「稍后自动送达」分支（消息只在内存）", r1 === false);
  await sleep(400);
  console.log(`   发送方内存待发队列: ${JSON.stringify(aFresh.pendingOutbound.map((x) => x.text))}`);

  /* ★ 关键：发送方关掉页面（刷新后走开，是非常常见的真实场景）。
     此时内存里的待发消息随进程消失，而服务端只有一个 key-exchange。 */
  aFresh.ws.close();
  await sleep(500);
  console.log("   发送方已关闭页面（内存待发队列随之消失）");

  /* 乙上线看收到什么 */
  const bIn = new R(bOff.my);
  await bIn.connect(B.token);
  await sleep(1400);
  console.log(`   乙收到 toast count = ${bIn.toast}`);
  console.log(`   乙落库的会话: ${JSON.stringify(bIn.stored)}`);
  const bMsg1 = bIn.stored.reduce((n, c) => n + c.msgs.length, 0);
  /* 修复后：key-exchange 不再被算进 count，所以这里应当**不弹 toast**。
     以前会弹「已收到 1 条离线消息」，而那是公钥不是消息 ——
     正是用户看到的「有提示没消息」。 */
  check("★ 修复：不再为「只收到公钥」弹「已收到 N 条离线消息」",
    !bIn.toast,
    `count=${bIn.toast}（应为 0 / 不弹）`);
  check("★ 该轮确实没有任何正文（发件人关页面 → 消息待发）",
    bMsg1 === 0, `消息 ${bMsg1} 条`);

  /* ══ 成因 2：/api/users 失败 → 消息落到孤立 serverId 键 ══ */
  console.log("\n【成因 2】收方 /api/users 拿不到（网络抖动）→ 消息落在哪个键上？");
  /* 先正经交换一次密钥：甲乙同时在线的正常聊天 */
  const aWarm = new R(aFresh.my);
  const bWarm = new R(bIn.my);
  await aWarm.connect(A.token);
  await bWarm.connect(B.token);
  await aWarm.ensureMy(); await bWarm.ensureMy();
  aWarm.ws.send(JSON.stringify({ type: "key-exchange", to: B.user.id, payload: { publicKey: aWarm.my.pubRaw } }));
  bWarm.ws.send(JSON.stringify({ type: "key-exchange", to: A.user.id, payload: { publicKey: bWarm.my.pubRaw } }));
  await sleep(800);
  check("甲已持有乙的公钥（可以加密）", !!aWarm.secret, aWarm.secret ? "" : "拿不到密钥，这节无法验证");
  if (!aWarm.secret) { aWarm.ws?.close(); bWarm.ws?.close(); console.log("\n（跳过成因2）"); process.exit(1); }

  bWarm.ws?.close(); await sleep(500);        // 乙离线
  for (let i = 1; i <= 2; i++) { await aWarm.send(B.user.id, `成因2-消息${i}`); await sleep(280); }
  await sleep(400);

  const bBad = new R(bIn.my);
  await bBad.connect(B.token, { usersFails: true });   // ★ /api/users 失败
  await sleep(1500);
  console.log(`   乙（/api/users 失败）落库: ${JSON.stringify(bBad.stored)}`);
  /* ⚠️ 键是**发送方 A 的 serverId**，不是 B 的 ——
     收消息时 `key = msg.from`（= 信封里的 from = 发件人 serverId），
     好友查找也是拿发件人 serverId 去比 `f.serverId`。
     历史上这里写的是 `c.key === B.user.id`，永远不成立，
     于是这条断言从一开始就在空跑（第一次跑就红着，容易被当成实现坏了）。 */
  const serverIdKeyed = bBad.stored.length > 0 && bBad.stored.every((c) => c.key === A.user.id);
  const msgCount = bBad.stored.reduce((n, c) => n + c.msgs.length, 0);
  /* 消息**仍然会**落在 serverId 键上 —— 这是既成事实，不是缺陷本身。
     缺陷是「落在那儿之后没人找得回来」，所以下面两条断言的方向是：
       ① 落键这件事要发生（否则本节没测到东西）；
       ② 但**必须留下 serverId 字段**，好让 rekeyConversationsByServerId
          在好友列表回来后把记录重挂到用户名键上。
     ⚠️ 这两条的期望值在 2026-09-21 被**翻转过**：原先写的是
     「这些会话还没有 serverId 字段」→ 缺陷存在才通过。那是缺陷特征化的
     写法，修完之后它就永远红着，很容易被误当成新回归。 */
  check("容器：消息确实落在了 serverId 键上（本节的前提）",
    serverIdKeyed && msgCount === 2,
    `键=${JSON.stringify(bBad.stored.map((c) => c.key.slice(0, 8) + "…"))} 消息=${msgCount} 条`);
  check("★ 修复：即使落在 serverId 键上，也记下了 serverId → 能给重挂键救回来",
    bBad.stored.every((c) => c.serverId === A.user.id),
    bBad.stored.every((c) => c.serverId === A.user.id)
      ? "有 serverId → rekeyConversationsByServerId 第二轮能匹配上"
      : `缺 serverId（实际=${JSON.stringify(bBad.stored.map((c) => c.serverId))}）→ 消息成了谁也找不回来的孤儿`);

  aFresh.ws?.close(); aWarm.ws?.close(); bIn.ws?.close(); bBad.ws?.close();
  console.log(`\n═══ 结果：${pass} 通过 / ${fail} 失败 ═══\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("异常:", e); process.exit(2); });
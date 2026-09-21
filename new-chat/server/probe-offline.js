/**
 * 复现「有收到离线消息的提示，但没有消息」。
 *
 * 思路：**严格照搬 app.js 的真实时序**，而不是照抄它的代码形状。
 * 关键时序事实（都已从源码核对过）：
 *
 *   1. initAfterAuth: friendsReady = api("/api/users") ...（与下面**并行**）
 *                    connectRelay();   ← 不等 friendsReady
 *   2. connectRelay: 注册 onMessage / onOfflineDelivered → relay.connect()
 *   3. 服务端 wss.on("connection"): hello → **立刻** flushOffline()
 *      即：离线消息在 WS 握手完成的那一刻就被推出来，
 *      而此刻 /api/users 很可能还在路上 → 前端 friends 仍是 []
 *
 * 所以这里故意让 /api/users 慢 800ms（模拟真实网络），
 * 看离线消息到达时会发生什么。
 *
 * 用法：BASE=http://127.0.0.1:3221 node probe-offline.js
 */
const WebSocket = require("ws");
const nodeCrypto = require("crypto").webcrypto;
const subtle = nodeCrypto.subtle;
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

const post = async (path, body, token) => {
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const get = async (path, token) => {
  const r = await fetch(BASE + path, { headers: token ? { Authorization: "Bearer " + token } : {} });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

/** 登录或注册（返回 { token, user }） */
async function ensureAccount(username, password, displayName) {
  let r = await post("/api/auth/login", { username, password });
  if (r.data.token) return r.data;
  r = await post("/api/auth/register", { username, password, displayName });
  if (!r.data.user) throw new Error(`注册失败 ${username}: ${JSON.stringify(r.data)}`);
  r = await post("/api/auth/login", { username, password });
  return r.data;
}

/** 建好友关系（互为 accepted）。先查已有好友，不够再发请求 + 接受。 */
async function ensureFriendship(a, b) {
  const list = await get("/api/users", a.token);
  if ((list.data.users || []).some((u) => u.id === b.user.id)) return true;

  await post("/api/friends/requests", { to: b.user.username }, a.token).catch(() => {});
  const reqs = await get("/api/friends/requests", b.token);
  const mine = (reqs.data.incoming || reqs.data.requests || []).find(
    (r) => r.from === a.user.id || r.fromId === a.user.id || r.user?.id === a.user.id || r.userId === a.user.id,
  );
  if (!mine) {
    console.log("   (拿不到好友请求详情，incoming =", JSON.stringify(reqs.data).slice(0, 300), ")");
    return false;
  }
  const id = mine.id ?? mine.requestId ?? mine.userId;
  await post(`/api/friends/requests/${id}/accept`, {}, b.token).catch(() => {});
  const after = await get("/api/users", a.token);
  return (after.data.users || []).some((u) => u.id === b.user.id);
}

/** 一个「照搬 app.js 语义」的客户端 */
class Client {
  constructor(name) {
    this.name = name;
    this.my = null;
    this.secret = null;
    this.peerPub = null;
    this.replySent = false;
    this.ws = null;
    /* 记录前端会关心的东西 */
    this.gotEnvelopes = [];   // 收到的原始信封（含 order）
    this.decrypted = [];      // 解密成功的明文
    this.decryptFailed = 0;
    this.offlineDelivered = null;
    this.usersReturnedAt = null;
    this.friends = null;      // 模拟 friends 数组
  }

  async ensureMy() {
    if (this.my) return this.my;
    const p = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    this.my = { priv: p.privateKey, pubRaw: b64e(await subtle.exportKey("raw", p.publicKey)) };
    return this.my;
  }

  async derive(peerPub) {
    const mine = await this.ensureMy();
    const pk = await subtle.importKey("raw", b64d(peerPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    this.secret = await subtle.deriveKey({ name: "ECDH", public: pk }, mine.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  /** 完全照搬 app.js 的 onMessage 时序（含「friends 没就绪就 await」那一句） */
  async handleMessage(env) {
    /* app.js:6109 */
    if (!this.friends || !this.friends.length) {
      await this.friendsReady;   // ← 与真实前端同一处等待
    }
    const friend = (this.friends || []).find((f) => f.serverId === env.from);
    const key = friend ? friend.id : env.from;   // app.js:6111
    let text;
    try {
      let secret = this.secret;
      if (!secret && env.payload?.spk) { await this.derive(env.payload.spk); secret = this.secret; }
      if (!secret) throw new Error("no-key");
      const plain = await subtle.decrypt(
        { name: "AES-GCM", iv: new Uint8Array(b64d(env.payload.iv)) }, secret, b64d(env.payload.ct));
      text = new TextDecoder().decode(plain);
    } catch {
      text = env.payload?.ct ? "[收到一条加密消息，当前设备无法解密]" : "[密文]";
      this.decryptFailed++;
    }
    this.decrypted.push({ key, text });
  }

  async connect(token, { usersDelayMs = 0 } = {}) {
    /* 模拟 initAfterAuth：friendsReady 与 connectRelay 并行 */
    this.friendsReady = (async () => {
      await sleep(usersDelayMs);
      const list = await get("/api/users", token);
      this.usersReturnedAt = Date.now();
      this.friends = (list.data.users || []).map((u) => ({ id: u.username, serverId: u.id }));
      return this.friends;
    })();

    const t = await post("/api/ws-ticket", {}, token);
    const ticket = t.data.ticket;
    if (!ticket) throw new Error("拿不到 ws 票据: " + JSON.stringify(t.data));

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/relay?ticket=${encodeURIComponent(ticket)}`);
      const timer = setTimeout(() => reject(new Error("连接超时")), 8000);
      ws.on("message", async (raw) => {
        const e = JSON.parse(raw.toString());
        if (e.type === "hello") {
          clearTimeout(timer);
          this.ws = ws;
          this.user = e.user;
          this.helloAt = Date.now();
          resolve(e);
          return;
        }
        this.gotEnvelopes.push(e.type);
        if (e.type === "message") { try { await this.handleMessage(e); } catch (err) { this.decrypted.push({ key: "?", text: "[handler 抛错] " + err.message }); } return; }
        if (e.type === "offline-delivered") { this.offlineDelivered = e.count; return; }
        if (e.type === "key-exchange") {
          const payload = e.payload || {};
          if (!payload.publicKey) return;
          const isNew = this.peerPub !== payload.publicKey;
          this.peerPub = payload.publicKey;
          await this.derive(payload.publicKey);
          if (isNew && !this.replySent) {
            this.replySent = true;
            const mine = await this.ensureMy();
            ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: mine.pubRaw } }));
          }
        }
      });
      ws.on("error", (err) => { clearTimeout(timer); reject(err); });
    });
  }

  /** 发一条加密消息 */
  async send(to, text) {
    if (!this.secret) return { ok: false, why: "无会话密钥" };
    const iv = nodeCrypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, this.secret, new TextEncoder().encode(text));
    this.ws.send(JSON.stringify({
      type: "message", to, id: "p" + Date.now() + Math.floor(Math.random() * 1e4),
      payload: { iv: b64e(iv), ct: b64e(ct), spk: this.my.pubRaw },
    }));
    return { ok: true };
  }
}

(async () => {
  console.log("\n═══ 离线消息复现 ═══\n");

  const A = await ensureAccount("probe_a", "chat123456", "探针A");
  const B = await ensureAccount("probe_b", "chat123456", "探针B");
  console.log(`账号就绪：A=${A.user.id.slice(0, 8)}  B=${B.user.id.slice(0, 8)}`);

  const friended = await ensureFriendship(A, B);
  check("A/B 互为好友（/api/users 能看到对方）", friended);

  /* ── 场景 1：B 离线时 A 发消息（先建立过密钥，模拟正常聊天） ── */
  console.log("\n1. 建立密钥 → B 下线 → A 发 3 条 → B 上线（/api/users 慢 800ms）");

  const c1a = new Client("A");
  const c1b = new Client("B");
  await c1a.connect(A.token);
  await c1b.connect(B.token);
  await c1a.ensureMy(); await c1b.ensureMy();
  c1a.ws.send(JSON.stringify({ type: "key-exchange", to: B.user.id, payload: { publicKey: c1a.my.pubRaw } }));
  c1b.ws.send(JSON.stringify({ type: "key-exchange", to: A.user.id, payload: { publicKey: c1b.my.pubRaw } }));
  await sleep(700);
  check("首轮密钥交换完成（A 有密钥）", !!c1a.secret, c1a.secret ? "" : "A 没拿到 B 的公钥");
  if (!c1a.secret) { console.log("   ⚠️ 无法继续（要先有密钥才能加密）"); process.exit(1); }

  /* B 下线 */
  c1b.ws.close();
  await sleep(500);

  /* A 发 3 条 */
  for (let i = 1; i <= 3; i++) { await c1a.send(B.user.id, `离线消息 ${i}`); await sleep(300); }
  await sleep(400);
  console.log("   A 已发出 3 条（B 离线，应进离线队列）");

  /* B 重新上线；故意让 /api/users 慢 800ms */
  const c2b = new Client("B");
  await c2b.connect(B.token, { usersDelayMs: 800 });
  const dtUsers = c2b.usersReturnedAt - c2b.helloAt;
  console.log(`   B 上线：hello=${c2b.helloAt}  /api/users 返回=${c2b.usersReturnedAt}  差 ${dtUsers}ms`);
  await sleep(1500);

  console.log(`   B 收到的信封序列: ${JSON.stringify(c2b.gotEnvelopes)}`);
  console.log(`   B 解出来的消息:   ${JSON.stringify(c2b.decrypted)}`);
  console.log(`   B 的 offline-delivered count = ${c2b.offlineDelivered}`);
  console.log(`   B 的 friends = ${JSON.stringify(c2b.friends)}`);

  check("B 收到 offline-delivered 提示", c2b.offlineDelivered > 0, `count=${c2b.offlineDelivered}`);
  const msgs = c2b.decrypted.filter((d) => d.text.startsWith("离线消息"));
  check("B 真的收到了这 3 条消息（不是只收到提示）", msgs.length === 3, `实得 ${msgs.length} 条`);
  check("这 3 条都落在同一个会话键上", new Set(msgs.map((m) => m.key)).size <= 1,
    "key(s)=" + JSON.stringify([...new Set(msgs.map((m) => m.key))]));

  /* ── 场景 2：全新设备（从没建立过密钥）收离线消息 ── */
  console.log("\n2. 全新设备（无任何密钥）收离线消息 —— 解密失败的那一类");

  /* C 从没和 A 聊过 → A 发消息时没有 C 的公钥 → 走 pendingOutbound，
     公钥交换信令会进离线队列。这里直接看：离线队列里 key-exchange 与
     message 的**到达顺序**，以及 count 是否把 key-exchange 也算进去了。 */
  const C = await ensureAccount("probe_c", "chat123456", "探针C");
  const friended2 = await ensureFriendship(A, C);
  check("A/C 互为好友", friended2);

  const c3a = new Client("A2");
  await c3a.connect(A.token);
  await c3a.ensureMy();
  /* 用旧的 c1b 的密钥发（A 与 C 之间还没有密钥）—— 直接手工发一条，
     模拟 A 在 C 离线时尝试发消息：没有 C 的公钥 → 前端会先发 key-exchange 再排队消息 */
  c3a.ws.send(JSON.stringify({ type: "key-exchange", to: C.user.id, payload: { publicKey: c3a.my.pubRaw, needKey: true } }));
  await sleep(300);
  /* 此时 C 离线，key-exchange 应入离线队列 */
  c3a.ws.close();
  await sleep(200);

  const c4c = new Client("C2");
  await c4c.connect(C.token, { usersDelayMs: 0 });
  await sleep(1200);
  console.log(`   C 收到的信封序列: ${JSON.stringify(c4c.gotEnvelopes)}`);
  console.log(`   C 的 offline-delivered count = ${c4c.offlineDelivered}`);

  check("离线队列里的 key-exchange 被算出 count（它并不是一条消息）",
    c4c.offlineDelivered >= 1 && c4c.gotEnvelopes.filter((t) => t === "message").length === 0,
    `count=${c4c.offlineDelivered} 但 message 数=0 → 提示数 ≠ 消息数`);

  const raw = await post("/api/debug/offline-count", {}, A.token).catch(() => null);
  if (raw) console.log("   (debug) ", JSON.stringify(raw.data).slice(0, 200));

  console.log(`\n═══ 结果：${pass} 通过 / ${fail} 失败 ═══\n`);
  c2b.ws?.close(); c4c.ws?.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("异常:", e); process.exit(2); });
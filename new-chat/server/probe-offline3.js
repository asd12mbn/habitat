/**
 * 判定「有提示没消息」是否由 **friends 就绪时序** 引起。
 *
 * 唯一要回答的问题：
 *   离线消息到达的那一刻，如果 /api/users 还没回来（friends 仍是 []），
 *   消息会不会被写到一个**界面永不渲染**的键上（serverId 而不是用户名）？
 *
 * 判据（必须落在**真实落库结果**上，不能落在「代码看起来等了」）：
 *   · messages 数组里的 key 是用户名  → 能渲染，没问题
 *   · messages 数组里的 key 是 serverId → 会话被孤立，界面看不到 = 用户报的现象
 *
 * 用法：BASE=http://127.0.0.1:3221 node probe-offline3.js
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
  list = await get("/api/users", u1.token);
  return (list.data.users || []).some((u) => u.id === u2.user.id);
}

const mkIdentity = async () => {
  const p = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  return { priv: p.privateKey, pubRaw: b64e(await subtle.exportKey("raw", p.publicKey)) };
};

/** 照搬 app.js 的 onMessage：含 `if (!friends.length) await friendsReady` */
class R {
  constructor(identity) { this.my = identity; this.secret = null; this.peerPub = null; this.replySent = false; this.stored = []; this.toast = null; this.friends = null; this.friendsReady = Promise.resolve(); }
  async ensureMy() { if (!this.my) this.my = await mkIdentity(); return this.my; }
  async derive(pub) {
    const mine = await this.ensureMy();
    const pk = await subtle.importKey("raw", b64d(pub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    this.secret = await subtle.deriveKey({ name: "ECDH", public: pk }, mine.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async onMessage(env) {
    if (!this.friends || !this.friends.length) await this.friendsReady;   // app.js:6109
    const friend = (this.friends || []).find((f) => f.serverId === env.from);
    const key = friend ? friend.id : env.from;                            // app.js:6111
    let text;
    try {
      let s = this.secret;
      if (!s && env.payload?.spk) { await this.derive(env.payload.spk); s = this.secret; }
      if (!s) throw new Error("no-key");
      text = new TextDecoder().decode(await subtle.decrypt(
        { name: "AES-GCM", iv: new Uint8Array(b64d(env.payload.iv)) }, s, b64d(env.payload.ct)));
    } catch { text = "[收到一条加密消息，当前设备无法解密]"; }
    /* appendIncoming：内部会建档 */
    this.stored.push({ key, text });
  }
  async connect(token, usersDelayMs = 0) {
    this.friendsReady = (async () => {
      await sleep(usersDelayMs);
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
        }
      });
      ws.on("error", (e) => { clearTimeout(timer); rej(e); });
    });
  }
  async send(to, text) {
    const iv = nc.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, this.secret, new TextEncoder().encode(text));
    this.ws.send(JSON.stringify({ type: "message", to, id: "r" + Date.now() + Math.floor(Math.random() * 1e4), payload: { iv: b64e(iv), ct: b64e(ct), spk: this.my.pubRaw } }));
  }
}

(async () => {
  console.log("\n═══ friends 时序 vs 消息落库键 ═══\n");

  const A = await ensureAccount("pr3_a", "chat123456", "甲");
  const B = await ensureAccount("pr3_b", "chat123456", "乙");
  const friended = await makeFriends(A, B);
  check("甲/乙 互为好友", friended, friended ? "" : "好友没建起来，结论会失真");

  const bId = await mkIdentity();

  /* 先让甲拿到乙的公钥：乙上线一次，交换完就下线 */
  console.log("\n0. 预热：交换一次密钥，让甲持有乙的公钥");
  const warmA = new R(await mkIdentity());
  const warmB = new R(bId);
  await warmA.connect(A.token);
  await warmB.connect(B.token);
  await warmA.ensureMy(); await warmB.ensureMy();
  warmA.ws.send(JSON.stringify({ type: "key-exchange", to: B.user.id, payload: { publicKey: warmA.my.pubRaw } }));
  warmB.ws.send(JSON.stringify({ type: "key-exchange", to: A.user.id, payload: { publicKey: warmB.my.pubRaw } }));
  await sleep(700);
  check("甲拿到会话密钥（可以加密了）", !!warmA.secret);
  warmB.ws.close();                       // 乙下线
  await sleep(500);

  /* 甲发 3 条（乙离线 → 入离线队列） */
  for (let i = 1; i <= 3; i++) { await warmA.send(B.user.id, `时序-消息${i}`); await sleep(280); }
  await sleep(400);
  const A1 = new R(warmA.my);
  console.log("   甲已发出 3 条并保留自己的身份密钥（模拟发送方不关页面）");

  /* ── 关键对比：收方「/api/users 慢」 vs 「/api/users 快」 ──
     ⚠️ 离线队列在「投递成功」后就会被 clearOffline 清空，
     所以每一轮都必须**重新制造**离线消息，否则第二轮拿到的是空队列，
     会误判成「时序问题导致消息丢失」。 */
  for (const usersDelayMs of [0, 900]) {
    console.log(`\n── 收方上线，/api/users 延迟 ${usersDelayMs}ms ──`);

    /* 制造这一轮的离线消息：乙先下线，甲再发 3 条 */
    const sender = new R(warmA.my);          // 复用甲的身份密钥 → 手里有乙的公钥
    await sender.connect(A.token);
    sender.ws.close();                       // 甲连接只为拿 user id，发消息用下面的 ws
    await sleep(200);

    /* 直接用 warmA 的连接发（它一直没关） */
    for (let i = 1; i <= 3; i++) { await warmA.send(B.user.id, `延迟${usersDelayMs}-消息${i}`); await sleep(280); }
    await sleep(400);

    const B2 = new R(bId);
    await B2.connect(B.token, usersDelayMs);
    await sleep(1600);

    const keys = [...new Set(B2.stored.map((s) => s.key))];
    const isServerIdKeyed = keys.length > 0 && keys.every((k) => k === B.user.id);
    const isUsernameKeyed = keys.length > 0 && keys.every((k) => k === A.user.username);
    console.log(`   toast count = ${B2.toast}`);
    console.log(`   落库键 = ${JSON.stringify(keys)}   (乙的 serverId=${B.user.id.slice(0, 8)}…  甲的用户名=${A.user.username})`);
    console.log(`   消息 = ${JSON.stringify(B2.stored.map((s) => s.text))}`);

    if (usersDelayMs === 0) {
      check("延迟 0ms：拿到 3 条且落在**用户名**键上", isUsernameKeyed && B2.stored.length === 3,
        `键=${JSON.stringify(keys)} 条数=${B2.stored.length}`);
    } else {
      check("★ 延迟 900ms：同样要拿到 3 条、且落在用户名键上",
        isUsernameKeyed && B2.stored.length === 3,
        isServerIdKeyed
          ? `落到了 serverId ${B.user.id.slice(0, 8)}… → 不在 friends 里，界面渲染不出来`
          : `键=${JSON.stringify(keys)} 条数=${B2.stored.length} toast=${B2.toast}`);
    }
    B2.ws?.close();
    await sleep(500);
  }

  console.log(`\n═══ 结果：${pass} 通过 / ${fail} 失败 ═══\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("异常:", e); process.exit(2); });
/**
 * 精确验证「有收到离线消息的提示，但没有消息」的真因。
 *
 * 上一版探针已经暴露两条线索：
 *   · 服务端补投本身正常：B 重连后确实收到了 ["message","message","message","offline-delivered"]
 *   · 但离线队列里可能只有 key-exchange，没有真正的 message
 *     （场景 2 实测：C 收到 ["key-exchange","offline-delivered"]，count=1，message 数=0）
 *
 * 本版聚焦三件事：
 *   1. 「提示数 ≠ 消息数」—— offline-delivered 的 count 把 key-exchange 也算进去了
 *   2. 「A 没有 B 的公钥时发消息 → 消息进内存队列 pendingOutbound，只有 key-exchange 入离线队列」
 *      → B 上线只看到提示、看不到消息；A 一关页面消息就永久丢
 *   3. 修正上一版的探针假象：B 必须复用同一把身份密钥
 *      （真实前端 ecdh-identity 存在 IndexedDB 保险库里，刷新不变）
 *
 * 用法：BASE=http://127.0.0.1:3221 node probe-offline2.js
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
  const r = await fetch(BASE + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

async function ensureAccount(username, password, displayName) {
  let r = await post("/api/auth/login", { username, password });
  if (r.data.token) return r.data;
  await post("/api/auth/register", { username, password, displayName });
  r = await post("/api/auth/login", { username, password });
  if (!r.data.token) throw new Error(`登录失败 ${username}: ${JSON.stringify(r.data)}`);
  return r.data;
}

/** 建立好友关系。
 *  注意：/api/friends/requests 的入参是 `query`（好友码或用户名），
 *  /api/friends/requests/:id/:action 的 :id 是**发起方的 user.id**，
 *  incoming 返回的是用户对象数组（见 store.getIncomingRequests）。 */
async function makeFriends(u1, u2) {
  let list = await get("/api/users", u1.token);
  if ((list.data.users || []).some((u) => u.id === u2.user.id)) return true;

  const req = await post("/api/friends/requests", { query: u2.user.username }, u1.token);
  if (req.data.error) console.log(`   (发起请求失败: ${req.data.error})`);

  const reqs = await get("/api/friends/requests", u2.token);
  const mine = (reqs.data.incoming || []).find((r) => r.id === u1.user.id);
  if (!mine) {
    console.log(`   (incoming 里没有 ${u1.user.username}：${JSON.stringify(reqs.data).slice(0, 200)})`);
    return false;
  }
  const acc = await post(`/api/friends/requests/${mine.id}/accept`, {}, u2.token);
  if (acc.data.error) console.log(`   (接受失败: ${acc.data.error})`);
  list = await get("/api/users", u1.token);
  return (list.data.users || []).some((u) => u.id === u2.user.id);
}

/** 一个「照搬 app.js 语义」的客户端；身份密钥可复用 */
class Client {
  constructor(name, identity = null) {
    this.name = name;
    this.my = identity;
    this.secret = null;
    this.peerPub = null;
    this.replySent = false;
    this.ws = null;
    this.got = [];               // 收到的信封类型序列
    this.messages = [];          // 解密成功的正文
    this.decryptFail = 0;
    this.offlineDelivered = null;
    this.friends = null;
    this.pendingOutbound = [];   // ★ 照搬前端的「待发队列」（纯内存）
    this.friendsReady = Promise.resolve();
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

  /** 照搬 app.js:6107-6147 的 onMessage */
  async handleMessage(env) {
    if (!this.friends || !this.friends.length) await this.friendsReady;
    const friend = (this.friends || []).find((f) => f.serverId === env.from);
    const key = friend ? friend.id : env.from;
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
      this.decryptFail++;
    }
    this.messages.push({ key, text, byServerIdKey: key === env.from });
  }

  /** 照搬 app.js:6486-6508 的错误/离线提示 */
  handleOfflineDelivered(count) { this.offlineDelivered = count; }

  async connect(token, opts = {}) {
    this.friendsReady = (async () => {
      await sleep(opts.usersDelayMs || 0);
      const list = await get("/api/users", token);
      this.friends = (list.data.users || []).map((u) => ({ id: u.username, serverId: u.id }));
      return this.friends;
    })();

    const t = await post("/api/ws-ticket", {}, token);
    if (!t.data.ticket) throw new Error("票据失败: " + JSON.stringify(t.data));
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/relay?ticket=${encodeURIComponent(t.data.ticket)}`);
      const timer = setTimeout(() => reject(new Error("连接超时")), 8000);
      ws.on("message", async (raw) => {
        const e = JSON.parse(raw.toString());
        if (e.type === "hello") { clearTimeout(timer); this.ws = ws; this.user = e.user; resolve(e); return; }
        this.got.push(e.type);
        if (e.type === "message") { await this.handleMessage(e); return; }
        if (e.type === "offline-delivered") { this.handleOfflineDelivered(e.count); return; }
        if (e.type === "key-exchange") {
          const payload = e.payload || {};
          if (!payload.publicKey) {
            if (payload.needKey) {
              const mine = await this.ensureMy();
              ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: mine.pubRaw } }));
            }
            await this.flushPending(e.from);
            return;
          }
          const isNew = this.peerPub !== payload.publicKey;
          this.peerPub = payload.publicKey;
          await this.derive(payload.publicKey);
          if ((isNew || payload.needKey) && !this.replySent) {
            this.replySent = true;
            const mine = await this.ensureMy();
            ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: mine.pubRaw } }));
          }
          await this.flushPending(e.from);
        }
      });
      ws.on("error", (err) => { clearTimeout(timer); reject(err); });
    });
  }

  async flushPending(serverId) {
    if (!this.pendingOutbound.length || !this.secret) return;
    const q = this.pendingOutbound.splice(0);
    for (const text of q) { await this.send(serverId, text); await sleep(250); }
  }

  /** 照搬 app.js:2417 sendRemoteText：没有密钥就进内存队列，只发 key-exchange */
  async sendRemote(toServerId, text) {
    if (!this.secret) {
      this.pendingOutbound.push(text);        // ★ 纯内存！关页面就丢
      const mine = await this.ensureMy();
      this.ws.send(JSON.stringify({ type: "key-exchange", to: toServerId, payload: { publicKey: mine.pubRaw, needKey: true } }));
      return false;                            // 前端此时提示「消息稍后自动送达」
    }
    await this.send(toServerId, text);
    return true;
  }

  async send(to, text) {
    const iv = nodeCrypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, this.secret, new TextEncoder().encode(text));
    this.ws.send(JSON.stringify({
      type: "message", to, id: "p" + Date.now() + Math.floor(Math.random() * 1e4),
      payload: { iv: b64e(iv), ct: b64e(ct), spk: this.my.pubRaw },
    }));
  }
}

(async () => {
  console.log("\n═══ 离线消息真因精确验证 ═══\n");

  const A = await ensureAccount("pr2_a", "chat123456", "甲");
  const B = await ensureAccount("pr2_b", "chat123456", "乙");
  const ok1 = await makeFriends(A, B);
  check("甲/乙 互为好友", ok1);
  if (!ok1) { console.log("   ⚠️ 好友关系没建起来，后续断言会失真"); }

  /* ── 场景 1：甲**已有**乙的公钥（聊过），乙离线，甲发 3 条 ── */
  console.log("\n【场景 1】甲已有乙的公钥 → 乙离线 → 甲发 3 条 → 乙上线");
  const bIdentity = (await (async () => {
    const p = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    return { priv: p.privateKey, pubRaw: b64e(await subtle.exportKey("raw", p.publicKey)) };
  })());

  const A1 = new Client("甲"); const B1 = new Client("乙", bIdentity);
  await A1.connect(A.token); await B1.connect(B.token);
  await A1.ensureMy(); await B1.ensureMy();
  A1.ws.send(JSON.stringify({ type: "key-exchange", to: B.user.id, payload: { publicKey: A1.my.pubRaw } }));
  B1.ws.send(JSON.stringify({ type: "key-exchange", to: A.user.id, payload: { publicKey: B1.my.pubRaw } }));
  await sleep(700);
  check("首轮交换后甲持有会话密钥", !!A1.secret);

  B1.ws.close();                       // 乙下线
  await sleep(500);
  for (let i = 1; i <= 3; i++) { await A1.send(B.user.id, `场景1-消息${i}`); await sleep(280); }
  await sleep(400);

  const B1b = new Client("乙", bIdentity);   // ★ 复用同一把身份密钥（= 刷新页面，保险库还在）
  await B1b.connect(B.token);
  await sleep(1500);
  console.log(`   乙收到的信封: ${JSON.stringify(B1b.got)}`);
  console.log(`   乙解出的正文: ${JSON.stringify(B1b.messages.map((m) => m.text))}`);
  check("乙收到 offline-delivered 提示", B1b.offlineDelivered > 0, `count=${B1b.offlineDelivered}`);
  const s1 = B1b.messages.filter((m) => m.text.startsWith("场景1-"));
  check("★ 乙真的收到了这 3 条消息", s1.length === 3, `实得 ${s1.length} 条`);
  check("★ 消息没有落到 serverId 键上（否则界面看不到）",
    s1.every((m) => !m.byServerIdKey), JSON.stringify(s1.map((m) => m.key)));
  B1b.ws?.close();

  /* ── 场景 2：甲**没有**乙的公钥（刷新后 / 从没聊过），乙离线，甲发 3 条 ── */
  console.log("\n【场景 2】甲没有乙的公钥 → 乙离线 → 甲发 3 条 → 乙上线");
  const A2 = new Client("甲2");                    // 新 Client = 刷新页面后内存密钥全空
  await A2.connect(A.token);
  await A2.ensureMy();
  check("甲2 手里确实没有会话密钥（模拟刷新后）", !A2.secret);

  B1b.ws?.close(); await sleep(400);               // 确保乙离线
  const sentResults = [];
  for (let i = 1; i <= 3; i++) {
    sentResults.push(await A2.sendRemote(B.user.id, `场景2-消息${i}`));
    await sleep(280);
  }
  await sleep(500);
  console.log(`   甲的发送结果: ${JSON.stringify(sentResults)}  （false = 走了「稍后自动送达」）`);
  console.log(`   甲的待发队列（纯内存）: ${JSON.stringify(A2.pendingOutbound)}`);

  check("★ 甲三条消息都没能发出去（进了内存队列）", sentResults.every((r) => r === false),
    JSON.stringify(sentResults));

  /* 现在乙上线 —— 看它收到的是消息还是只有 key-exchange */
  const bId2 = bIdentity;
  const B2 = new Client("乙", bId2);
  await B2.connect(B.token);
  await sleep(1500);
  console.log(`   乙收到的信封: ${JSON.stringify(B2.got)}`);
  console.log(`   乙的 offline-delivered count = ${B2.offlineDelivered}`);
  const s2 = B2.messages.filter((m) => m.text.startsWith("场景2-"));
  console.log(`   乙解出的正文: ${JSON.stringify(B2.messages.map((m) => m.text))}`);

  check("★★ 乙被告知「收到离线消息」，但里面一条正文都没有",
    B2.offlineDelivered > 0 && s2.length === 0,
    `count=${B2.offlineDelivered}，正文 ${s2.length} 条 → 正是用户报的「有提示没消息」`);
  check("★ 离线队列里的 key-exchange 被计入 count（它不是消息）",
    B2.got.includes("key-exchange") && B2.got.filter((t) => t === "message").length === 0,
    `信封=${JSON.stringify(B2.got)}`);

  /* ── 场景 3：甲关掉页面 → 内存队列里的消息永久丢失 ── */
  console.log("\n【场景 3】甲在补发前关掉页面 → 那 3 条消息去哪了？");
  A2.ws.close();                                   // 关页面：内存队列随进程消失
  await sleep(600);
  const B3 = new Client("乙", bId2);
  await B3.connect(B.token);
  await sleep(1200);
  const s3 = B3.messages.filter((m) => m.text.startsWith("场景2-"));
  console.log(`   乙这次收到的: ${JSON.stringify(B3.got)}  正文 ${JSON.stringify(B3.messages.map((m) => m.text))}`);
  check("★★ 场景2 的 3 条消息永久丢失（服务端从未收到它们）", s3.length === 0,
    s3.length === 0 ? "已被静默丢弃 —— 用户以为发出去了" : `竟收到 ${s3.length} 条`);
  B3.ws?.close();

  console.log(`\n═══ 结果：${pass} 通过 / ${fail} 失败 ═══\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("异常:", e); process.exit(2); });
/**
 * 复现「两端都显示在线，但消息发不出去」。
 *
 * 与 connect 后立即发消息不同，这里刻意模拟**真实浏览器时序**：
 *   1. 两端各自连上（拿到 hello）
 *   2. 各自向对方推公钥（模拟 onHello 里的 ensureMyKeys + sendSignal）
 *   3. 等一小会儿，让 key-exchange 往返完成
 *   4. 再发消息
 *
 * 如果第 4 步失败，说明问题在发送/密钥逻辑；
 * 如果第 4 步成功，说明问题在浏览器侧（fetch 相对路径、缓存等），
 * 需要换一种方式复现。
 */
const WebSocket = require("ws");
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const nodeCrypto = require("crypto").webcrypto;
const subtle = nodeCrypto.subtle;
const rand = (a) => nodeCrypto.getRandomValues(a);
const b64e = (b) => Buffer.from(b).toString("base64");
const b64d = (s) => Buffer.from(s, "base64");

const BASE = process.env.BASE || "https://127.0.0.1:3101"; // port-check: fixture
const WS = process.env.WS || "wss://127.0.0.1:3101/relay"; // port-check: fixture

const login = async (u, p) => {
  const r = await fetch(BASE + "/api/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: u, password: p }),
  });
  return r.json();
};

const ticket = async (token) => {
  const r = await fetch(BASE + "/api/ws-ticket", { method: "POST", headers: { Authorization: "Bearer " + token } });
  return (await r.json()).ticket;
};

class Client {
  constructor(name) {
    this.name = name; this.my = null; this.sec = null; this.seen = [];
    this.peerPub = null;          // 已见过的对方公钥指纹
    this.replySent = false;       // 本轮是否已回执过
  }

  async ensureMy() {
    /* 与修复后的 app.js 一致：**本机唯一身份密钥**，与联系人无关。
       旧实现按联系人生成，同一设备会存在多把密钥，导致
       「用 P1 广播、拿 P2 加密」，对方必然解不开。 */
    if (this.my) return this.my;
    const p = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    this.my = { priv: p.privateKey, pubRaw: b64e(await subtle.exportKey("raw", p.publicKey)) };
    return this.my;
  }

  async derive(peerPub) {
    const mine = await this.ensureMy();
    const pk = await subtle.importKey("raw", b64d(peerPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    this.sec = await subtle.deriveKey({ name: "ECDH", public: pk }, mine.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    console.log(`   [${this.name}] 派生: 我的私钥(公钥=${mine.pubRaw.slice(0, 12)}) + 对方公钥=${peerPub.slice(0, 12)}`);
    return this.sec;
  }

  async connect(tok) {
    const t = await ticket(tok);
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(WS + "?ticket=" + encodeURIComponent(t), { rejectUnauthorized: false });
      const timer = setTimeout(() => reject(new Error("超时")), 8000);
      ws.on("message", async (raw) => {
        const e = JSON.parse(raw.toString());
        if (e.type === "hello") { clearTimeout(timer); this.ws = ws; this.user = e.user; resolve(e); return; }
        if (e.type === "key-exchange") {
          this.seen.push("kx");
          /* 严格照搬修复后 app.js 的 handleKeyExchange 语义：
             只在「公钥是新的」或「对方明确索要」时回执，且每轮最多一次。 */
          const payload = e.payload || {};
          if (!payload.publicKey) {
            if (payload.needKey) {
              const mine = await this.ensureMy();
              ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: mine.pubRaw } }));
            }
            return;
          }
          const isNew = this.peerPub !== payload.publicKey;
          this.peerPub = payload.publicKey;
          await this.derive(payload.publicKey);
          if ((isNew || payload.needKey === true) && !this.replySent) {
            this.replySent = true;
            const mine = await this.ensureMy();
            ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: mine.pubRaw } }));
          }
          return;
        }
        if (e.type === "message") {
          this.seen.push("msg");
          try {
            const plain = await subtle.decrypt(
              { name: "AES-GCM", iv: new Uint8Array(b64d(e.payload.iv)) }, this.sec, b64d(e.payload.ct));
            this.received = new TextDecoder().decode(plain);
          } catch { this.received = "[解密失败]"; }
          return;
        }
        if (e.type === "error") this.seen.push("err:" + e.code);
      });
      ws.on("error", (err) => { clearTimeout(timer); reject(err); });
    });
  }

  async send(to, text) {
    if (!this.sec) return { ok: false, why: "无会话密钥" };
    const iv = rand(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv }, this.sec, new TextEncoder().encode(text));
    const payload = { iv: b64e(iv), ct: b64e(ct), spk: this.my.pubRaw };
    console.log(`   [${this.name}] 加密所用: 我的公钥=${this.my.pubRaw.slice(0, 12)} 对方公钥=${(this.peerPub || "").slice(0, 12)}`);
    this.ws.send(JSON.stringify({ type: "message", to, payload }));
    return { ok: true };
  }
}

(async () => {
  console.log("═══ 复现「都显示在线但发不了消息」 ═══\n");

  const a = await login("alice", "chat123456");
  const b = await login("bob", "chat123456");
  if (!a.token || !b.token) { console.log("登录失败", a.error, b.error); return; }

  const A = new Client("alice");
  const B = new Client("bob");

  const helloA = await A.connect(a.token);
  const helloB = await B.connect(b.token);

  console.log("1) 两端连接成功");
  console.log("   alice 看到的在线名单:", helloA.onlineUsers.length, "人");
  console.log("   bob   看到的在线名单:", helloB.onlineUsers.length, "人");

  /* 模拟 onHello：各自向在线名单里的人推公钥 */
  await A.ensureMy();
  await B.ensureMy();
  A.ws.send(JSON.stringify({ type: "key-exchange", to: b.user.id, payload: { publicKey: A.my.pubRaw } }));
  B.ws.send(JSON.stringify({ type: "key-exchange", to: a.user.id, payload: { publicKey: B.my.pubRaw } }));

  console.log("\n2) 双方互推公钥   A.seen =", A.seen.join(","), " B.seen =", B.seen.join(","));
  await new Promise((r) => setTimeout(r, 600));
  console.log("   等待后          A.seen =", A.seen.join(","), " B.seen =", B.seen.join(","));
  console.log("   A 有会话密钥?", !!A.sec, "  B 有会话密钥?", !!B.sec);

  console.log("\n3) A → B 发消息");
  const r = await A.send(b.user.id, "你好 Bob");
  console.log("   发送结果:", JSON.stringify(r));
  await new Promise((r) => setTimeout(r, 800));
  console.log("   B 收到的内容:", B.received || "(什么都没收到)");
  console.log("   B.seen =", B.seen.join(","));

  A.ws.close();
  B.ws.close();
})().catch((e) => console.error("异常:", e));

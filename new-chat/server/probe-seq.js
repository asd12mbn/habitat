/* 打印双方的密钥交换时序，看看到底是谁先谁后导致密钥不一致 */
const WebSocket = require("ws");
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const c = require("crypto").webcrypto, s = c.subtle;
const b64e = (b) => Buffer.from(b).toString("base64");
const b64d = (x) => Buffer.from(x, "base64");
const BASE = process.env.BASE || "https://127.0.0.1:3101"; // port-check: fixture
const WS = process.env.WS || "wss://127.0.0.1:3101/relay"; // port-check: fixture
const log = [];

const login = async (u) => (await (await fetch(BASE + "/api/auth/login", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: u, password: "chat123456" }) })).json());
const ticket = async (t) => (await (await fetch(BASE + "/api/ws-ticket", {
  method: "POST", headers: { Authorization: "Bearer " + t } })).json()).ticket;

(async () => {
  const a = await login("alice"), b = await login("bob");
  const mk = async () => {
    const p = await s.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    return { priv: p.privateKey, pub: b64e(await s.exportKey("raw", p.publicKey)) };
  };
  const A = { me: await mk(), peer: null, sec: null, replied: false };
  const B = { me: await mk(), peer: null, sec: null, replied: false };

  const derive = async (self, peerPub) => {
    const pk = await s.importKey("raw", b64d(peerPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    self.sec = await s.deriveKey({ name: "ECDH", public: pk }, self.me.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  };

  const open = async (tok) => new Promise((res) => {
    const ws = new WebSocket(WS + "?ticket=" + encodeURIComponent(tok), { rejectUnauthorized: false });
    res(ws);
  });

  const wsa = await open(await ticket(a.token));
  const wsb = await open(await ticket(b.token));

  const wire = (self, ws, name, proto) => {
    ws.on("message", async (raw) => {
      const e = JSON.parse(raw.toString());
      if (e.type === "hello") { self.user = e.user; return; }
      if (e.type === "key-exchange" && e.payload && e.payload.publicKey) {
        const isNew = self.peer !== e.payload.publicKey;
        self.peer = e.payload.publicKey;
        await derive(self, e.payload.publicKey);
        log.push(name + " 收到对端公钥 " + e.payload.publicKey.slice(0, 10) + " → 派生完成");
        if ((isNew || e.payload.needKey) && !self.replied) {
          self.replied = true;
          ws.send(JSON.stringify({ type: "key-exchange", to: e.from, payload: { publicKey: self.me.pub } }));
          log.push(name + " 回执自己的公钥 " + self.me.pub.slice(0, 10));
        } else {
          log.push(name + " 不回执（已回执过或非新公钥）");
        }
      }
      if (e.type === "message") {
        let txt; try { txt = new TextDecoder().decode(await s.decrypt({ name: "AES-GCM", iv: new Uint8Array(b64d(e.payload.iv)) }, self.sec, b64d(e.payload.ct))); }
        catch (err) { txt = "[解密失败]"; }
        log.push(name + " 收到消息 → " + txt);
        self.received = txt;
      }
    });
  };
  wire(A, wsa, "alice", null);
  wire(B, wsb, "bob", null);

  await new Promise((r) => setTimeout(r, 500));
  log.push("--- alice 广播自己的公钥 ---");
  wsa.send(JSON.stringify({ type: "key-exchange", to: b.user.id, payload: { publicKey: A.me.pub } }));
  await new Promise((r) => setTimeout(r, 800));

  log.push("--- alice 发消息（用它当前派生出的密钥）---");
  const iv = c.getRandomValues(new Uint8Array(12));
  const ct = await s.encrypt({ name: "AES-GCM", iv }, A.sec, new TextEncoder().encode("测试"));
  wsa.send(JSON.stringify({ type: "message", to: b.user.id, payload: { iv: b64e(iv), ct: b64e(ct), spk: A.me.pub } }));
  await new Promise((r) => setTimeout(r, 600));

  console.log(log.join("\n"));
  console.log("\nalice 会话密钥存在?", !!A.sec, "  bob 会话密钥存在?", !!B.sec);
  wsa.close(); wsb.close();
})();

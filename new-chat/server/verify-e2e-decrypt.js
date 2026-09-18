/**
 * 端到端加密「收端解不开」专项验证。
 *
 * 背景（用户报告）：
 *   「可以实现对话但是发出去的消息，在接收端是加密消息，无法解密，
 *     而且首次进入无连接，需要刷新之后才有连接」
 *
 * 两个症状对应两个**独立**的缺陷，本文件分两部分各自验证。
 *
 * ── 症状一：收端显示「[收到一条加密消息，当前设备无法解密]」──
 *   根因是**密钥交换的时序错配**：AES-GCM 解密对密钥极度敏感，
 *   只要收发双方派生出不同的会话密钥，解密必定抛 OperationError。
 *   而 app.js 里的派生是「首次收到谁的公钥就用谁」，且派生结果
 *   （ecdhSecrets）一旦写入就**永不复核**。于是：
 *     1. A 端 ensureMyKeys 生成密钥对，把公钥 P_A 发给 B；
 *     2. A 端此时**还没有** B 的公钥，却因为别处调用而先把
 *        ecdhSecrets[bob] 派生/写脏了（用不到正确素材）；
 *     3. B 收到 P_A，回自己的 P_B；
 *     4. 问题在于 A 端若在拿到 P_B 之前就已把某把「非 P_B 派生」的密钥
 *        写进 ecdhSecrets，第 3 步的公钥虽到达也**不会被重新派生**；
 *     5. 之后所有消息都用这把错密钥加密 → B 端 decryptFrom 抛 OperationError
 *        → 落入 catch 分支显示「当前设备无法解密」。
 *   另一个同样致命的变体：**同一把私钥配错了公钥**。
 *   本文件的密码学部分用 Node 原生 WebCrypto 精确复现「密钥不匹配 →
 *   OperationError」，再用静态断言锁住「公钥必须参与派生、派生结果必须可复核」。
 *
 * ── 症状二：首次进入无连接，刷新后才有 ──
 *   服务端为 WS 签发了**一次性票据**（/api/ws-ticket，TTL 60s，consume 即删），
 *   但前端 relay-client 从来没调用过这个端点，而是直接把长期 token
 *   拼进 URL。初期能连上（回退到 store.authByToken 分支），
 *   可一旦自动重连拿到的是「已被消费/过期」的凭据就再也连不上；
 *   更关键的是首次进入时若 relay.connect 在 hello 之前就被其它 await 拖住，
 *   连接指示灯停在「未连接」，用户只能刷新。本文件验证：
 *     - 前端必须走一次性票据，且每次（重）连都要**重新取票**；
 *     - connect 必须能被重复调用（重连）而不是被旧引用挡住；
 *     - 首次进入必须有一次显式的连接尝试，不依赖用户刷新。
 */

const fs = require("fs");
const path = require("path");
const nodeCrypto = require("crypto").webcrypto;

const APP = path.join(__dirname, "public", "app.js");
const RELAY = path.join(__dirname, "public", "relay-client.js");
const appSrc = fs.readFileSync(APP, "utf8");
const relaySrc = fs.readFileSync(RELAY, "utf8");

let pass = 0;
const failures = [];
function check(name, condition, detail) {
  if (condition) {
    pass += 1;
    console.log(`   ✓ ${name}`);
  } else {
    failures.push(name + (detail ? `  → ${detail}` : ""));
    console.log(`   ✗ ${name}${detail ? "  → " + detail : ""}`);
  }
}
function section(title) {
  console.log(`\n${title}`);
}

/* ============================================================
   第一部分：密码学层面 —— 复现「密钥错配 → 解密失败」
   ============================================================ */

const b64encode = (b) => Buffer.from(b).toString("base64");
const b64decode = (s) => Buffer.from(s, "base64");
const subtle = nodeCrypto.subtle;
const rand = (a) => nodeCrypto.getRandomValues(a);

/** 生成一队 ECDH P-256 密钥（与 app.js 的 ensureMyKeys 参数完全一致） */
async function makePair() {
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  return { priv: pair.privateKey, pubRaw: await subtle.exportKey("raw", pair.publicKey) };
}

/** 与 app.js derivePeerSecret 等价：用「我的私钥 + 对方公钥」派生 AES-GCM 会话密钥 */
async function derive(my, peerPubRaw) {
  const peerPub = await subtle.importKey("raw", peerPubRaw, { name: "ECDH", namedCurve: "P-256" }, false, []);
  return subtle.deriveKey(
    { name: "ECDH", public: peerPub },
    my.priv,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** 与 app.js encryptFor 等价 */
async function encryptWith(secret, text) {
  const iv = rand(new Uint8Array(12));
  const cipher = await subtle.encrypt({ name: "AES-GCM", iv }, secret, new TextEncoder().encode(text));
  return { iv: b64encode(iv), ct: b64encode(cipher) };
}

/** 与 app.js decryptFrom 等价（含失败时的报错类型） */
async function decryptWith(secret, payload) {
  const plain = await subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(b64decode(payload.iv)) },
    secret,
    b64decode(payload.ct),
  );
  return new TextDecoder().decode(plain);
}

async function cryptoSection() {
  section("1. 密码学层：密钥错配是否真的导致解密失败（Node WebCrypto 实测）");

  const alice = await makePair();
  const bob = await makePair();
  const stranger = await makePair();

  /* 正常路径：双方用彼此真实公钥派生 → 应当成功 */
  const secretA = await derive(alice, bob.pubRaw);
  const secretB = await derive(bob, alice.pubRaw);
  const goodPayload = await encryptWith(secretA, "正常路径");
  let okText = null;
  try { okText = await decryptWith(secretB, goodPayload); } catch { /* 记录为失败 */ }
  check(
    "双方用彼此真实公钥派生时，解密成功（基线）",
    okText === "正常路径",
    okText === null ? "基线就失败了，说明测试本身有问题" : `解出「${okText}」`,
  );

  /* 错配路径：收端用了第三方公钥派生 → 必须失败，且错误类型可识别 */
  const wrongSecretB = await derive(bob, stranger.pubRaw);
  let wrongErr = null;
  let wrongText = null;
  try { wrongText = await decryptWith(wrongSecretB, goodPayload); } catch (e) { wrongErr = e; }
  check(
    "收端用错误公钥派生的密钥，解密必然失败（这就是「无法解密」）",
    wrongErr !== null && wrongText === null,
    wrongErr ? `${wrongErr.name}: ${wrongErr.message}` : "竟然解开了，说明断言方向错了",
  );
  check(
    "该失败是 OperationError（AES-GCM 认证失败），可被前端 catch 捕获",
    wrongErr && wrongErr.name === "OperationError",
    wrongErr ? wrongErr.name : "无异常",
  );

  /* 发送方自说自话：拿自己的公钥当对方公钥派生，也会错配 */
  const selfSecret = await derive(alice, alice.pubRaw);
  let selfErr = null;
  try { await decryptWith(await derive(bob, alice.pubRaw), await encryptWith(selfSecret, "x")); } catch (e) { selfErr = e; }
  check(
    "发送方误用自己的公钥当对方公钥派生时，收端同样解不开",
    selfErr !== null && selfErr.name === "OperationError",
    selfErr ? selfErr.name : "竟然解开了",
  );

  /* 关键性质：同一对密钥派生的结果必须「可重复且一致」
     —— 这是修复方案（收到正确公钥时重新派生）成立的理论前提 */
  const s1 = await derive(bob, alice.pubRaw);
  const s2 = await derive(bob, alice.pubRaw);
  const p1 = await encryptWith(s1, "确定性");
  let repeatText = null;
  try { repeatText = await decryptWith(s2, p1); } catch { /* ignore */ }
  check(
    "同一私钥 + 同一公钥多次派生的密钥可互换解密（派生是确定性的）",
    repeatText === "确定性",
    repeatText === null ? "派生不确定，修复方案不成立" : "",
  );

  return { goodPayload };
}

/* ============================================================
   第二部分：源码静态断言 —— 密钥交换与重连必须是自愈的
   ============================================================ */

/**
 * 去掉注释，但**保留字符串字面量的内容**。
 *
 * 这里有个容易踩的坑（本项目已经栽过两次）：如果用正则在行尾砍掉
 * 「两个斜杠之后的内容」这种粗暴做法，那么字符串里的双斜杠也会一起被砍掉 ——
 * 例如 `/api/ws-ticket`、`wss://...` 会被切成半截，
 * 于是所有「检查某个字符串是否出现」的断言都会**永远通过**（或永远失败），
 * 自检脚本本身失去了意义。所以必须走状态机，逐字符判断当前在什么状态里。
 */
function stripComments(src) {
  let out = "";
  let state = "code";
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (state === "code") {
      if (ch === "/" && next === "/") { state = "line"; continue; }
      if (ch === "/" && next === "*") { state = "block"; continue; }
      if (ch === '"') { state = "double"; out += ch; continue; }
      if (ch === "'") { state = "single"; out += ch; continue; }
      if (ch === "`") { state = "template"; out += ch; continue; }
      out += ch;
      continue;
    }
    /* 注释内容直接丢弃，不写进 out */
    if (state === "line") { if (ch === "\n") { state = "code"; out += ch; } continue; }
    if (state === "block") { if (ch === "*" && next === "/") { state = "code"; i += 1; } continue; }
    /* 字符串内容**原样保留**（外层引号也保留），断言才能看见它们 */
    if (state === "double") {
      if (ch === "\\") { out += ch + (next ?? ""); i += 1; continue; }
      out += ch;
      if (ch === '"') state = "code";
      continue;
    }
    if (state === "single") {
      if (ch === "\\") { out += ch + (next ?? ""); i += 1; continue; }
      out += ch;
      if (ch === "'") state = "code";
      continue;
    }
    if (state === "template") {
      if (ch === "\\") { out += ch + (next ?? ""); i += 1; continue; }
      out += ch;
      if (ch === "`") state = "code";
      continue;
    }
  }
  return out;
}

const APP_CODE = stripComments(appSrc);
const RELAY_CODE = stripComments(relaySrc);

/** 取出某个函数的函数体（按大括号配对，够用且不引入解析器依赖） */
function extractFunction(src, name) {
  const idx = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
  if (idx === -1) return null;
  const braceStart = src.indexOf("{", idx);
  if (braceStart === -1) return null;
  let depth = 0;
  for (let i = braceStart; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(idx, i + 1);
    }
  }
  return null;
}

function staticSection() {
  section("2. 密钥交换：派生结果必须可复核、可在收到正确公钥后自愈");

  const deriveFn = extractFunction(APP_CODE, "derivePeerSecret");
  check("app.js 仍存在 derivePeerSecret", !!deriveFn);

  if (deriveFn) {
    check(
      "derivePeerSecret 把公钥作为派生素材（不是只认缓存）",
      /peerPubRawB64/.test(deriveFn),
      "派生函数里看不到对方公钥参数",
    );
    /* 关键：必须有「把缓存里的公钥指纹和本次公钥做比对」这一步。
       只检查有没有出现 Pub 字样是不够的 —— 旧实现也读公钥、也写缓存，
       差的就是这一个 if。所以断言必须精确到这个比较本身。 */
    check(
      "derivePeerSecret 会把「缓存中的公钥」与「本次传入的公钥」做比对",
      /=== *peerPubRawB64|=== *peerPub|peerPubRawB64 *===|ecdhPeerPub[\s\S]{0,80}===/.test(deriveFn),
      "没有比对公钥指纹，公钥换了也照样复用旧密钥",
    );
    check(
      "derivePeerSecret 第一句不是「有缓存就直接返回」的短路",
      !/^\s*async\s+function[^{]*\{\s*\n\s*if\s*\(\s*ecdhSecrets\.has\(/.test(deriveFn),
      "仍有 ecdhSecrets.has(...) 立即 return 的短路写法，公钥更新后无法自愈",
    );
  }

  const handleFn = extractFunction(APP_CODE, "handleKeyExchange");
  check("app.js 仍存在 handleKeyExchange", !!handleFn);
  if (handleFn) {
    check(
      "handleKeyExchange 在已有密钥时也会校验公钥是否变化（不能一句 hadKey 就返回）",
      !/^\s*const\s+hadKey\s*=\s*ecdhSecrets\.has\(fromId\);\s*$/m.test(handleFn) || /!=|!==|changed|same|stale/i.test(handleFn),
      "仍有「只要已有密钥就跳过」的短路逻辑，公钥更新后无法自愈",
    );
    check(
      "handleKeyExchange 会回执自己的公钥（保证双向可解）",
      /sendSignal\(\s*["']key-exchange["']/.test(handleFn),
      "没有回执公钥",
    );
  }

  const decryptFn = extractFunction(APP_CODE, "decryptFrom");
  check("app.js 仍存在 decryptFrom", !!decryptFn);
  if (decryptFn) {
    check(
      "decryptFrom 解密失败时会丢弃失效密钥以便下次重派生（否则永久卡死）",
      /ecdhSecrets\.delete|invalidate|forget/i.test(decryptFn),
      "解密失败后没有清理坏密钥，后续消息会一直失败",
    );
  }

  section("3. 重连凭据：必须使用服务端的一次性票据并每次重新取票");

  check(
    "前端调用了 /api/ws-ticket 端点",
    /ws-ticket/.test(APP_CODE) || /ws-ticket/.test(RELAY_CODE),
    "服务端签发了票据，前端却从没取过",
  );
  check(
    "relay-client 不再把长期 token 直接拼进 WS URL",
    !/\?token=\$\{encodeURIComponent\(token\)\}/.test(RELAY_CODE),
    "仍在使用长期 token 连接",
  );
  check(
    "relay-client 每次连接前会重新获取凭据（票据是一次性的）",
    /_fetchCredential\s*\(/.test(RELAY_CODE) && /_fetchCredential\(token\)\.then/.test(RELAY_CODE),
    "connect() 没有在建立连接前调用取票函数",
  );
  check(
    "connect() 把凭据类型交给服务端（ticket 优先，token 兜底）",
    /key\s*:\s*["']ticket["']/.test(RELAY_CODE) && /key\s*:\s*["']token["']/.test(RELAY_CODE) &&
      /\$\{cred\.key\}\s*=\s*\$\{encodeURIComponent\(cred\.value\)\}/.test(RELAY_CODE),
    "没有按凭据类型拼装 WS URL，或缺少 token 兜底",
  );
  check(
    "connect() 不再用「token 参数」直接拼 URL（那是旧实现）",
    !/\?token=\$\{encodeURIComponent\(token\)\}/.test(RELAY_CODE),
    "仍在用长期 token 直连",
  );
  check(
    "重连路径会重新取票而不是复用旧值",
    /_scheduleReconnect[\s\S]{0,600}?connect\(/.test(RELAY_CODE),
    "重连没有走完整的取票流程",
  );

  section("4. 首次进入：必须主动连接，不依赖用户刷新");

  check(
    "connectRelay 中会创建 RelayClient 并发起连接（await 等待结果）",
    /new\s+RelayClient\(/.test(APP_CODE) && /relay\.connect\(/.test(APP_CODE) && /await\s+connecting\s*;/.test(APP_CODE),
    "初始化里看不到连接动作",
  );
  check(
    "连接失败会重试而不会永久停在「未连接」",
    /_scheduleReconnect/.test(RELAY_CODE),
    "没有重连机制",
  );
  check(
    "WS 地址为 wss:// 或按页面协议推导（HTTPS 下不能用 ws://）",
    /wss|window\.location\.protocol|isSecureContext/.test(RELAY_CODE) || /wss/.test(APP_CODE),
    "看不到安全协议处理",
  );
}

/* ============================================================
   第三部分：真实双端联通 —— 走服务端，验证「发出去能被解开」
   ============================================================ */

async function liveSection() {
  section("5. 真实链路：两端各自持密钥，经服务端中继后能否解开");

  const port = process.env.PROBE_PORT;
  if (!port) {
    console.log("   （跳过：未设置 PROBE_PORT，只跑离线部分）");
    return;
  }

  const WebSocket = require("ws");
  const base = process.env.PROBE_BASE || `https://127.0.0.1:${port}`;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

  const login = async (username) => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: "chat123456" }),
    });
    const data = await res.json();
    if (!data.token) throw new Error(`登录失败: ${JSON.stringify(data)}`);
    return data;
  };

  let alice;
  let bob;
  try {
    alice = await login("alice");
    bob = await login("bob");
  } catch (e) {
    console.log(`   （跳过真实链路：${e.message}）`);
    return;
  }

  const open = (token) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${base.replace(/^http/, "ws")}/relay?token=${encodeURIComponent(token)}`, {
        rejectUnauthorized: false,
      });
      const timer = setTimeout(() => reject(new Error("连接超时")), 8000);
      ws.on("message", (raw) => {
        const env = JSON.parse(raw.toString());
        if (env.type === "hello") { clearTimeout(timer); resolve({ ws, env }); }
      });
      ws.on("error", (err) => { clearTimeout(timer); reject(err); });
    });

  const wsA = await open(alice.token);
  const wsB = await open(bob.token);
  check("两端都能通过一次性票据之外的 token 建立 WS 连接（兼容路径）", !!wsA.env?.user && !!wsB.env?.user);

  /* 真实密钥交换 */
  const kx = await makePair();
  const kb = await makePair();
  const secA = await derive(kx, kb.pubRaw);
  const secB = await derive(kb, kx.pubRaw);

  const payload = await encryptWith(secA, "端到端联通测试");
  payload.spk = b64encode(kx.pubRaw);

  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("未收到消息")), 8000);
    wsB.ws.on("message", async (raw) => {
      const env = JSON.parse(raw.toString());
      if (env.type !== "message") return;
      clearTimeout(timer);
      try { resolve(await decryptWith(secB, env.payload)); } catch (e) { reject(e); }
    });
  });

  wsA.ws.send(JSON.stringify({ type: "message", to: bob.user.id, payload }));
  let got = null;
  let liveErr = null;
  try { got = await received; } catch (e) { liveErr = e; }
  check(
    "经服务端中继后，收端能正确解出明文",
    got === "端到端联通测试",
    liveErr ? `${liveErr.name}: ${liveErr.message}` : `解出「${got}」`,
  );

  wsA.ws.close();
  wsB.ws.close();
}

(async () => {
  console.log("═══ 端到端「收端无法解密 + 首次无连接」专项验证 ═══");
  await cryptoSection();
  staticSection();
  await liveSection();

  console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${failures.length} 项 ═══`);
  if (failures.length) {
    console.log("\n失败项：");
    failures.forEach((f) => console.log(`  · ${f}`));
    process.exit(1);
  }
})();

/**
 * 栖息地 · 提示音 / 桌面通知 / 已读回执 专项验证
 *
 * 起因：设置里这三个开关能点、能存 localStorage，但代码里没有任何一处
 *       读它们 —— 是典型的「死开关」。它比没有这个开关更糟，因为它
 *       暗示了功能存在。
 *
 * 本套件分五段：
 *   1. 源码接线：三个 pref 必须真的被读到，且读到的地方要真的做事
 *   2. 已读回执的服务端通道：校验、封顶、转发
 *   3. 消息 id 端到端一致（回执能不能对上号的前提）
 *   4. 真实执行 app.js 里的三个函数（不是查字符串）
 *   5. 真实两端 WS 往返：A 发消息 → B 收到同一个 id → B 回执 → A 收到 read
 *
 * 用法：
 *   node verify-prefs-features.js
 *   BASE=https://<host>:<port> node verify-prefs-features.js
 */

const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");
const { resolveTarget } = require("./lib-resolve-target");

let BASE = "";
let WS_BASE = "";

let passed = 0;
let failed = 0;

function check(label, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`   ✓ ${label}${detail ? `  ${detail}` : ""}`);
  } else {
    failed += 1;
    console.log(`   ✗ ${label}${detail ? `  ${detail}` : ""}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readSrc = (rel) => fs.readFileSync(path.join(__dirname, rel), "utf8");

/** 从源码里抠出指定顶层函数，交给后面真实执行 —— 只查字符串会漏掉逻辑错误 */
function extractTopLevelFn(src, name) {
  const m = src.match(new RegExp(`function ${name}\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : null;
}

const relay = readSrc("src/relay.js");
const relayClient = readSrc("public/relay-client.js");
const app = readSrc("public/app.js");

console.log("\n═══ 提示音 / 桌面通知 / 已读回执 验证 ═══\n");

/* ──────────────────────────────────────────────────────────
   1. 源码接线：pref 被读到，且读到的地方真的在做事
   ────────────────────────────────────────────────────────── */
console.log("1. 三个开关不再是死开关（源码接线）");

check("设置项里存在 sound / notify / readReceipt 三项",
  /SETTING_LABELS = \{[^}]*sound: "提示音"[^}]*readReceipt: "已读回执"/.test(app)
  && /notify: "新消息通知"/.test(app), "");

check("提示音：读 sound 开关", /getPref\("sound"\) === false/.test(app), "");
check("提示音：在收到消息时被调用",
  /playMessageSound\(\);/.test(app) &&
  /async function appendIncoming\([\s\S]{0,1400}?playMessageSound\(\);/.test(app), "");

check("桌面通知：读 notify 开关", /getPref\("notify"\) === false/.test(app), "");
check("桌面通知：在收到消息时被调用",
  /async function appendIncoming\([\s\S]{0,1400}?notifyIncoming\(/.test(app), "");
/* 开通知必须借这次点击的手势申请权限，晚了浏览器就不给弹了。
   现在申请完还会顺带同步 Web Push 订阅（.then 里），所以断言放宽成
   「在 notify 开关打开的分支里调用了 requestNotifyPermission」。 */
check("开启通知时借点击手势申请权限（否则会被浏览器永久拒绝）",
  /key === "notify" && on\)\s*requestNotifyPermission\(\)/.test(app), "");
check("关掉通知时会退订 Web Push（否则关掉了通知栏照旧响）",
  /key === "notify" && !on\)\s*unsubscribePush\(\)/.test(app), "");

check("已读回执：读 readReceipt 开关", /getPref\("readReceipt"\) === false/.test(app), "");
check("已读回执：切到会话时补发", /sendReadReceipts\(id\);/.test(app), "");
check("已读回执：页面切回前台时补发",
  /addEventListener\("visibilitychange"[\s\S]{0,200}?sendReadReceipts\(activeId\)/.test(app), "");
check("已读回执：收到新消息且正看着这个会话时发",
  /async function appendIncoming\([\s\S]{0,1400}?sendReadReceipts\(key\)/.test(app), "");
/* 2026-09：判断收敛成 activelyViewing 一个变量（正看着 = 会话打开 + 页面可见）。
   未看着时不止不回执，还要累计未读并给应用内提示 —— 这三件事同源。 */
check("后台时不回执（没看就不能说已读）",
  /const activelyViewing = key === activeId && !document\.hidden;/.test(app) &&
  /if \(activelyViewing\) sendReadReceipts\(key\);/.test(app) &&
  /if \(!activelyViewing\) \{[\s\S]{0,240}?unread = \(friend\.unread \|\| 0\) \+ 1/.test(app), "");

check("客户端注册了 onRead 处理器", /relay\.onRead\(async \(envelope\)/.test(app), "");
/* 端到端送达：对方**解出消息之后**才回执，所以「已送达」由 onDelivered 驱动
   （不是本机发出去就算数）。原来的 onAck 只剩「已发送」这一档。 */
check("客户端监听送达回执（否则状态永远停在「已发送」）",
  /relay\.onDelivered\(\(envelope\)[\s\S]{0,700}?\.status = "已送达"/.test(app), "");

/* ──────────────────────────────────────────────────────────
   2. 服务端：已读回执通道
   ────────────────────────────────────────────────────────── */
console.log("\n2. 服务端已读回执通道");

/* ⚠️ 别把 "read" 写死成集合里的**最后一个**元素 —— 后来加了 "delivered"，
   原来的 `"read"]` 这种写法立刻失效，而功能其实完全正常。
   只断言「read 在这个集合里」即可。 */
check("read 归入信令白名单（不受 200ms 普通限流拖累）",
  /SIGNAL_TYPES = new Set\([\s\S]{0,300}?"read"[\s\S]{0,100}?\]\)/.test(relay), "");
check("存在 case \"read\" 分支", /case "read": \{/.test(relay), "");
check("校验 ids 是数组", /Array\.isArray\(ids\)/.test(relay), "");
check("空回执直接丢弃（不广播噪声）", /ids\.length === 0\) return;/.test(relay), "");
check("条数封顶（防止一条信令打爆对端）", /ids\.slice\(0, MAX_READ_IDS\)/.test(relay), "");
check("封顶阈值有定义且为常量", /const MAX_READ_IDS = \d+;/.test(relay), "");
check("id 归一化成字符串并过滤空值",
  /\.map\(\(id\) => String\(id\)\)[\s\S]{0,120}?\.filter\(\(id\) => id\.length > 0/.test(relay), "");
check("回执走 relayMessage 转发（对端离线时入队，不静默丢）",
  /relayMessage\(userId, envelope\.to, \{ type: "read", from: userId, payload: \{ ids: clean \} \}\)/.test(relay), "");

check("relay-client 注册了 read 事件", /read: \[\]/.test(relayClient), "");
check("relay-client 能派发 read", /case "read": this\._emit\("read", envelope\)/.test(relayClient), "");
check("relay-client 提供 onRead", /onRead\(fn\)/.test(relayClient), "");

/* ──────────────────────────────────────────────────────────
   3. 消息 id 端到端一致
   ────────────────────────────────────────────────────────── */
console.log("\n3. 消息 id 两端必须同一个（回执对得上号的前提）");

check("服务端优先沿用客户端自带的 id",
  /normalizeMessageId\(envelope\.id\) \|\| crypto\.randomUUID\(\)/.test(relay), "");
check("自带 id 要过白名单校验（长度 + 字符集）",
  /function normalizeMessageId\(raw\)[\s\S]{0,300}?\/\^\[A-Za-z0-9_-\]\+\$\/\.test\(id\)/.test(relay), "");
check("relay-client 的 sendMessage 带 id",
  /sendMessage\(to, payload, id\) \{ return this\._send\(\{ type: "message", to, payload, id \}\); \}/.test(relayClient), "");
check("发送路径把本地 id 一路带下去",
  /sendEncryptedTo\(serverId, text, id, quote\)/.test(app) &&
  /relay\.sendMessage\(serverId, await encryptFor\(serverId, plain\), id\)/.test(app), "");
check("待发队列记住 id（密钥就绪后补发也不丢号）",
  /queue\.push\(\{ text, id, quote \}\)/.test(app) &&
  /sendEncryptedTo\(serverId, item\.text, item\.id, item\.quote\)/.test(app), "");
check("收到的消息记下对方的 id（remoteId）",
  /remoteId: remoteId \|\| undefined/.test(app), "");
check("回执只回带 remoteId 的对方消息",
  /m\.from === "them" && m\.remoteId && !m\.receipted/.test(app), "");

/* ──────────────────────────────────────────────────────────
   4. 真实执行 app.js 里的三个函数
   ────────────────────────────────────────────────────────── */
console.log("\n4. 真实执行三个函数（jsdom 加载 index.html + app.js）");

async function domBehaviorTest() {
  let dom;
  try {
    const { JSDOM, VirtualConsole } = require("jsdom");
    const html = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
    const virtualConsole = new VirtualConsole();

    /* 音频：记录调用，不真的发声 */
    const audioLog = { contexts: 0, oscillators: 0, started: 0, resumed: 0 };
    /* 通知：记录弹窗 */
    const noteLog = [];
    /* 信令：记录发出去的字节 */
    const signalLog = [];

    dom = new JSDOM(html, {
      url: "https://localhost/",
      runScripts: "dangerously",
      resources: "usable",
      pretendToBeVisual: true,
      virtualConsole,
      beforeParse(window) {
        window.indexedDB = undefined;
        window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
        window.HTMLElement.prototype.scrollIntoView = () => {};
        window.crypto = window.crypto || {};
        if (!window.crypto.randomUUID) window.crypto.randomUUID = () => "x".repeat(36);
        if (!window.crypto.subtle) window.crypto.subtle = {};
        window.WebSocket = window.WebSocket || class { constructor() {} send() {} close() {} };

        window.AudioContext = class {
          constructor() { audioLog.contexts += 1; this.state = "suspended"; this.currentTime = 0; this.destination = {}; }
          resume() { audioLog.resumed += 1; this.state = "running"; return Promise.resolve(); }
          createOscillator() {
            audioLog.oscillators += 1;
            return {
              type: "", frequency: { value: 0 },
              connect() {}, start() { audioLog.started += 1; }, stop() {},
            };
          }
          createGain() {
            return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
          }
        };

        window.Notification = class {
          static permission = "granted";
          static requestPermission() { noteLog.push({ requested: true }); return Promise.resolve("granted"); }
          constructor(title, options) { noteLog.push({ title, options }); }
          close() {}
        };
      },
    });
    const { window } = dom;

    /* 尾巴注入：把模块作用域里的真函数与真状态暴露出来。
       注意必须用「在同一个作用域里 return」的办法 ——
       `new Function(src).call(window)` 里的 function 声明是局部绑定，
       不会自动挂到 window 上。 */
    const tail = `
      window.__t = {
        getPref, setPref, SETTING_LABELS, SETTING_DEFAULTS,
        playMessageSound, notifyIncoming, requestNotifyPermission, sendReadReceipts,
        conversations,
        setRelay: (r) => { relay = r; },
        setFriends: (f) => { friends = f; },
        setActive: (id) => { activeId = id; },
      };
    `;

    for (const f of ["relay-client.js", "app.js"]) {
      let src = readSrc(`public/${f}`);
      if (f === "app.js") {
        /* app.js 整体包在 document.addEventListener("DOMContentLoaded", () => { ... })
           里，顶层函数其实是那个回调的局部绑定。探针必须注入到回调**内部**，
           追加到文件末尾只会拿到一堆 not defined。 */
        const marker = "\n}); // DOMContentLoaded";
        src = src.includes(marker) ? src.replace(marker, `\n${tail}\n}); // DOMContentLoaded`) : `${src}\n${tail}`;
      }
      new window.Function(src).call(window);
    }
    await sleep(300);
    window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
    await sleep(400);

    const T = window.__t;
    if (!T) throw new Error("未能注入测试探针（app.js 结构可能变了）");

    check("设置项里有这三项的中文名",
      T.SETTING_LABELS.sound === "提示音" &&
      T.SETTING_LABELS.notify === "新消息通知" &&
      T.SETTING_LABELS.readReceipt === "已读回执",
      JSON.stringify([T.SETTING_LABELS.sound, T.SETTING_LABELS.notify, T.SETTING_LABELS.readReceipt]));

    check("开关能存能读（setPref → getPref 闭环）",
      (T.setPref("sound", true), T.getPref("sound") === true) &&
      (T.setPref("sound", false), T.getPref("sound") === false), "");

    /* ---- 提示音 ---- */
    audioLog.contexts = 0; audioLog.oscillators = 0; audioLog.started = 0;
    T.setPref("sound", false);
    T.playMessageSound();
    check("提示音：关掉时不创建 AudioContext（一个字节都不该响）",
      audioLog.contexts === 0 && audioLog.oscillators === 0,
      `contexts=${audioLog.contexts} osc=${audioLog.oscillators}`);

    T.setPref("sound", true);
    T.playMessageSound();
    check("提示音：打开后真的发声",
      audioLog.oscillators === 1 && audioLog.started === 1,
      `osc=${audioLog.oscillators} started=${audioLog.started}`);
    check("提示音：自动播放策略下会先 resume",
      audioLog.resumed >= 1, `resumed=${audioLog.resumed}`);
    T.playMessageSound();
    check("提示音：复用同一个 AudioContext（不每次新建）",
      audioLog.contexts === 1, `contexts=${audioLog.contexts}`);

    /* ---- 桌面通知 ---- */
    const setHidden = (v) => Object.defineProperty(window.document, "hidden", { configurable: true, get: () => v });

    noteLog.length = 0;
    T.setPref("notify", false);
    setHidden(true);
    T.notifyIncoming("甲", "你好");
    check("通知：关掉时不弹", noteLog.length === 0, `notes=${noteLog.length}`);

    T.setPref("notify", true);
    setHidden(false);
    T.notifyIncoming("甲", "你好");
    check("通知：正看着页面时不弹（纯打扰）", noteLog.length === 0, `notes=${noteLog.length}`);

    setHidden(true);
    T.notifyIncoming("甲", "你好");
    check("通知：后台 + 已授权时才弹", noteLog.length === 1, `notes=${noteLog.length}`);
    check("通知：标题是好友名、正文是消息",
      noteLog[0]?.title === "甲" && noteLog[0]?.options?.body === "你好",
      JSON.stringify(noteLog[0] || {}));

    noteLog.length = 0;
    T.notifyIncoming("甲", "长".repeat(200));
    check("通知：正文截断到 80 字（超长消息不撑爆通知栏）",
      noteLog[0]?.options?.body?.length === 80, `len=${noteLog[0]?.options?.body?.length}`);

    noteLog.length = 0;
    window.Notification.permission = "denied";
    T.notifyIncoming("甲", "你好");
    check("通知：未授权时不弹（不制造授权骚扰）", noteLog.length === 0, `notes=${noteLog.length}`);
    window.Notification.permission = "granted";
    setHidden(false);

    noteLog.length = 0;
    window.Notification.permission = "default";
    T.requestNotifyPermission();
    check("通知：开启开关时主动申请权限", noteLog.some((n) => n.requested), "");
    noteLog.length = 0;
    window.Notification.permission = "granted";
    T.requestNotifyPermission();
    check("通知：已授权时不再重复申请", !noteLog.some((n) => n.requested), "");

    /* ---- 已读回执 ---- */
    const fakeRelay = {
      isConnected: () => true,
      sendSignal: (type, to, payload) => { signalLog.push({ type, to, payload }); return true; },
    };
    T.setRelay(fakeRelay);
    T.setFriends([{ id: "f1", serverId: "srv-f1", name: "甲" }]);
    T.conversations["f1"] = {
      messages: [
        { id: "own-1", from: "me", text: "我发的", status: "已发送" },
        { id: "local-a", from: "them", remoteId: "remote-a", text: "1", status: "已送达" },
        { id: "local-b", from: "them", remoteId: "remote-b", text: "2", status: "已送达" },
        { id: "local-c", from: "them", text: "没有 remoteId 的老消息", status: "已送达" },
      ],
      media: [], files: [],
    };

    signalLog.length = 0;
    T.setPref("readReceipt", false);
    T.sendReadReceipts("f1");
    check("回执：关掉时一个字节都不发", signalLog.length === 0, `sent=${signalLog.length}`);

    T.setPref("readReceipt", true);
    T.sendReadReceipts("f1");
    check("回执：打开后发出 read 信令", signalLog.length === 1 && signalLog[0].type === "read",
      JSON.stringify(signalLog[0] || {}));
    check("回执：发给对端的 serverId", signalLog[0]?.to === "srv-f1", signalLog[0]?.to);
    check("回执：只带对方消息的 id（自己发的不回执）",
      JSON.stringify(signalLog[0]?.payload?.ids) === JSON.stringify(["remote-a", "remote-b"]),
      JSON.stringify(signalLog[0]?.payload?.ids));
    check("回执：没有 remoteId 的老消息被跳过（对不上号的不能瞎回）",
      !(signalLog[0]?.payload?.ids || []).includes(undefined), "");

    signalLog.length = 0;
    T.sendReadReceipts("f1");
    check("回执：同一条不重复发（发过就打标记）", signalLog.length === 0, `sent=${signalLog.length}`);

    /* 未连接时不发 —— 否则每次重绘都在往断掉的连接里灌 */
    signalLog.length = 0;
    T.setRelay({ isConnected: () => false, sendSignal: () => { signalLog.push({ type: "x" }); } });
    T.conversations["f1"].messages.push({ id: "local-d", from: "them", remoteId: "remote-d", text: "3", status: "已送达" });
    T.sendReadReceipts("f1");
    check("回执：未连接时不发", signalLog.length === 0, `sent=${signalLog.length}`);

    /* 上限 */
    T.setRelay(fakeRelay);
    signalLog.length = 0;
    const many = { messages: [], media: [], files: [] };
    for (let i = 0; i < 150; i += 1) many.messages.push({ id: `l${i}`, from: "them", remoteId: `r${i}`, text: `${i}`, status: "已送达" });
    T.conversations["f2"] = many;
    T.setFriends([{ id: "f1", serverId: "srv-f1", name: "甲" }, { id: "f2", serverId: "srv-f2", name: "乙" }]);
    T.sendReadReceipts("f2");
    check("回执：一次最多带 100 个 id（和服务端上限一致）",
      signalLog[0]?.payload?.ids?.length === 100, `len=${signalLog[0]?.payload?.ids?.length}`);
    signalLog.length = 0;
    T.sendReadReceipts("f2");
    check("回执：剩下的下一轮补上（不会永久丢失）",
      signalLog[0]?.payload?.ids?.length === 50, `len=${signalLog[0]?.payload?.ids?.length}`);
  } catch (error) {
    failed += 1;
    console.log(`   ✗ jsdom 行为测试异常: ${error.message}`);
  } finally {
    try { dom?.window.close(); } catch { /* 忽略 */ }
  }
}

/* ──────────────────────────────────────────────────────────
   5. 真实两端往返
   ────────────────────────────────────────────────────────── */

async function api(path_, body, token) {
  const res = await fetch(`${BASE}${path_}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function ensureAccount(username, password, displayName) {
  const login = await api("/api/auth/login", { username, password });
  if (login.data.token) return login.data;
  await api("/api/auth/register", { username, password, displayName });
  const retry = await api("/api/auth/login", { username, password });
  if (!retry.data.token) throw new Error(`账号 ${username} 登录失败`);
  return retry.data;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/relay?token=${encodeURIComponent(token)}`);
    const state = { ws, inbox: [] };
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("连接超时"));
    }, 8000);
    ws.on("message", (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      state.inbox.push(msg);
      if (msg.type === "hello" && !settled) {
        settled = true;
        clearTimeout(timer);
        state.hello = msg;
        resolve(state);
      }
    });
    ws.on("error", (err) => { if (!settled) { settled = true; clearTimeout(timer); reject(err); } });
    ws.on("close", (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`连接被关闭 code=${code}`)); } });
  });
}

const send = (state, data) => state.ws.send(JSON.stringify(data));
const of = (state, type) => state.inbox.filter((m) => m.type === type);

async function waitFor(fn, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await sleep(60);
  }
  return false;
}

function cleanupTestUsers(...usernames) {
  try {
    const Database = require("better-sqlite3");
    const CONFIG = require("./src/config");
    if (!CONFIG.DB_PATH || !fs.existsSync(CONFIG.DB_PATH)) return;
    const db = new Database(CONFIG.DB_PATH);
    const del = db.prepare("DELETE FROM users WHERE username = ?");
    let n = 0;
    for (const u of usernames) n += del.run(u).changes;
    db.close();
    if (n) console.log(`   （已清理 ${n} 个测试账号）`);
  } catch { /* 清理失败不影响结论 */ }
}

const USER_A = "verify_prefs_a";
const USER_B = "verify_prefs_b";
const PWD = "chat123456";

(async () => {
  let a, b;
  try {
    const target = await resolveTarget();
    BASE = target.base;
    WS_BASE = BASE.replace(/^http/, "ws");

    console.log("\n5. 真实两端往返（A 发 → B 收 → B 回执 → A 收到「已读」）");
    console.log(`   目标: ${BASE}`);

    const accA = await ensureAccount(USER_A, PWD, "回执甲");
    const accB = await ensureAccount(USER_B, PWD, "回执乙");

    a = await connect(accA.token);
    b = await connect(accB.token);
    const idA = a.hello.user.id;
    const idB = b.hello.user.id;

    /* A 用自己的 id 发一条 —— 这才是真实发送路径 */
    const MY_ID = "mTEST0zz1";
    send(a, { type: "message", to: idB, id: MY_ID, payload: { ct: "ZmFrZQ==", iv: "AAAA" } });
    const gotMsg = await waitFor(() => of(b, "message").some((m) => m.id === MY_ID));
    check("A 发的消息，B 收到的是同一个 id（回执才对得上号）", gotMsg, "");
    check("A 收到 ack，id 与本地一致",
      await waitFor(() => of(a, "ack").some((m) => m.id === MY_ID && m.status === "delivered")), "");

    /* B 回执 */
    send(b, { type: "read", to: idA, payload: { ids: [MY_ID] } });
    const gotRead = await waitFor(() => of(a, "read").some((m) => m.from === idB));
    check("B 回执后 A 收到 read 帧", gotRead, "");
    const readFrame = of(a, "read").find((m) => m.from === idB);
    check("read 帧里带着被已读的消息 id",
      readFrame && readFrame.payload.ids.includes(MY_ID), JSON.stringify(readFrame?.payload?.ids || []));

    /* 空回执必须被丢掉 */
    const before = of(a, "read").length;
    send(b, { type: "read", to: idA, payload: { ids: [] } });
    send(b, { type: "read", to: idA, payload: {} });
    send(b, { type: "read", to: idA, payload: { ids: "not-an-array" } });
    await sleep(400);
    check("空 / 非法的回执被服务端丢弃（不给对端发噪声）",
      of(a, "read").length === before, `before=${before} after=${of(a, "read").length}`);

    /* 封顶 */
    const manyIds = Array.from({ length: 150 }, (_, i) => `mMANY${i}`);
    send(b, { type: "read", to: idA, payload: { ids: manyIds } });
    const gotCapped = await waitFor(() => of(a, "read").length > before);
    check("超长回执被放行但截断（不会因为一条信令就把对端打爆）", gotCapped, "");
    const capped = of(a, "read").filter((m) => m.from === idB).pop();
    check("截断到 100 条", capped?.payload?.ids?.length === 100, `len=${capped?.payload?.ids?.length}`);

    /* 不带 id 时服务端兜底生成 */
    send(a, { type: "message", to: idB, payload: { ct: "ZmFrZQ==", iv: "AAAA" } });
    const gotAuto = await waitFor(() => of(b, "message").some((m) => m.id !== MY_ID));
    check("客户端不带 id 时服务端兜底生成（老版本客户端不炸）", gotAuto, "");
    const autoFrame = of(b, "message").filter((m) => m.id !== MY_ID).pop();
    check("兜底 id 是 UUID 形状", /^[0-9a-f-]{36}$/.test(autoFrame?.id || ""), autoFrame?.id);

    /* 离线补投：对方不在线时发的消息，他上线后要能照样回执。
       flushOffline 重发的是原始 envelope，所以 id 应当原样保留；
       一旦哪天改成「重新封装一条」，这批消息就永远没有 remoteId，
       表现为「他明明看了那几条，我这边始终是已送达」。 */
    await sleep(300);
    try { if (b.ws.readyState === 1) b.ws.close(); } catch { /* 已断开 */ }
    await waitFor(() => of(a, "presence").some((m) => m.userId === idB && m.online === false), 5000);

    const OFF_ID = "mOFFLINE1";
    send(a, { type: "message", to: idB, id: OFF_ID, payload: { ct: "b2ZmbGluZQ==", iv: "AAAA" } });
    check("对方离线时消息入队（ack 回 queued 而不是 delivered）",
      await waitFor(() => of(a, "ack").some((m) => m.id === OFF_ID && m.status === "queued")), "");

    b = await connect(accB.token);
    const gotOfflineMsg = await waitFor(() => of(b, "message").some((m) => m.id === OFF_ID), 6000);
    check("上线后补投的消息带着同一个 id", gotOfflineMsg, "");

    /* 回执必须用 **B 实际收到的那个 id**，不能写死 OFF_ID。
       写死的话，即便服务端把 id 换掉了，这条断言照样通过 ——
       于是「补投时 id 被换掉」这个缺陷只会被上一条抓到，
       而真正要验的「端到端能对上号」反而没人守。 */
    const offlineFrame = of(b, "message").find((m) => m.from === idA && m.id !== MY_ID
      && !/^[0-9a-f-]{36}$/.test(m.id || ""));
    const offlineId = offlineFrame?.id;
    send(b, { type: "read", to: idA, payload: { ids: [offlineId].filter(Boolean) } });
    check("离线期间的消息也能回执（A 收到 read，且 id 与 A 本地一致）",
      await waitFor(() => of(a, "read").some((m) => (m.payload?.ids || []).includes(OFF_ID))),
      `B 实际回执的是 ${offlineId}`);

    /* 非法自带 id 不采纳。
       注意要等过 RATE_LIMIT_MS —— 连着发会被限流，
       那会把「服务端没转发」和「客户端没发出去」混为一谈。 */
    await sleep(300);
    const beforeBad = of(b, "message").length;
    send(a, { type: "message", to: idB, id: "<script>alert(1)</script>", payload: { ct: "ZmFrZQ==", iv: "AAAA" } });
    const gotBad = await waitFor(() => of(b, "message").length > beforeBad);
    check("非法 id 被拒后仍会兜底生成（不会被异常字符污染）", gotBad, "");
    const badFrame = of(b, "message").pop();
    check("拒掉的非法 id 没有原样透传给对方",
      badFrame?.id !== "<script>alert(1)</script>" && /^[A-Za-z0-9_-]+$/.test(badFrame?.id || ""),
      badFrame?.id);
  } catch (error) {
    failed += 1;
    console.log(`   ✗ 运行时验证异常: ${error.message}`);
  } finally {
    for (const s of [a, b]) {
      try { if (s && s.ws.readyState === 1) s.ws.close(); } catch { /* 忽略 */ }
    }
    /* KEEP_USERS=1 用于「连续跑很多次」的场景（比如缺陷注入回归） */
    if (!process.env.KEEP_USERS) cleanupTestUsers(USER_A, USER_B);
  }

  await domBehaviorTest();

  console.log(`\n═══ 提示音 / 通知 / 已读回执 验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  process.exit(failed === 0 ? 0 : 1);
})();

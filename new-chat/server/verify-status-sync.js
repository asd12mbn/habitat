/**
 * 栖息地 · 在线状态实时同步 与 HTTPS 直达 专项验证
 *
 * 覆盖两件事：
 *   1. 本机切换「在线 / 离开 / 隐身」，对方要**立刻**看到
 *      （历史 bug：applySelfStatus 只改了本地 DOM 和 localStorage，
 *        一个字节都没发给服务端，于是切了跟没切一样）
 *   2. 开了 TLS 就下发 HSTS，让浏览器第二次起直接走 https，
 *      不再每次导航都白跑一趟 http → 302 → 重新握手
 *
 * 用法：
 *   node verify-status-sync.js              # 自动探测本机正在跑的服务
 *   BASE=https://<host>:<port> node verify-status-sync.js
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

const store = readSrc("src/store.js");
const relay = readSrc("src/relay.js");
const server = readSrc("server.js");
const config = readSrc("src/config.js");
const relayClient = readSrc("public/relay-client.js");
const app = readSrc("public/app.js");

console.log("\n═══ 在线状态同步 + HTTPS 直达 验证 ═══\n");

/* ──────────────────────────────────────────────────────────
   1. 服务端：状态是被当成一等公民存的，而不是顺手塞进 online 布尔
   ────────────────────────────────────────────────────────── */
console.log("1. 服务端能存、能校验、能广播自选状态");

check("store 维护独立的 status 集合（不挤在 online 里）",
  /this\.statuses\s*=\s*new Map\(\)/.test(store), "");
check("只接受 online / away / invisible 三种取值",
  /SELF_STATUSES\s*=\s*new Set\(\[["']online["'],\s*["']away["'],\s*["']invisible["']\]\)/.test(store), "");
check("setStatus 对非法值返回 false（不静默接受）",
  /setStatus\(userId,\s*status\)\s*\{[\s\S]{0,160}?!SELF_STATUSES\.has\(status\)\)\s*return false/.test(store), "");
check("没连上时 getStatus 一律返回 offline",
  /getStatus\(userId\)\s*\{[\s\S]{0,120}?!this\.online\.has\(userId\)\)\s*return ["']offline["']/.test(store), "");
check("离线会把状态一起清掉（避免脏数据残留）",
  /setOffline\(userId\)\s*\{[\s\S]{0,160}?this\.statuses\.delete\(userId\)/.test(store), "");
check("提供 getStatusMap 供 hello 一次性下发",
  /getStatusMap\(\)\s*\{[\s\S]{0,200}?return map;/.test(store), "");

check("relay 有独立的 status 消息分支",
  /envelope\.type === ["']status["']/.test(relay), "");
check("status 分支校验非法值并回 BAD_STATUS",
  /!store\.setStatus\(userId, envelope\.status\)\)/.test(relay) && /BAD_STATUS/.test(relay), "");
check("status 分支带限流（防止脚本狂刷广播）",
  /envelope\.type === ["']status["']\)\s*\{[\s\S]{0,260}?allowSignal\(client, ["']status["']\)/.test(relay), "");
check("presence 广播带上 status 字段",
  /type: ["']presence["'],[\s\S]{0,400}?status: store\.getStatus\(userId\)/.test(relay), "");
check("存在 broadcastStatus 向其他人广播",
  /function broadcastStatus\(userId, status\)/.test(relay) && /type: ["']status["'], userId, status/.test(relay), "");
check("hello 下发整份状态表",
  /statuses: store\.getStatusMap\(\)/.test(relay), "");
check("/api/users 返回 status（刷新后不用等对方再切一次）",
  /status: store\.getStatus\(u\.id\)/.test(server), "");

/* ──────────────────────────────────────────────────────────
   2. 客户端：切换状态必须真的发出去
   ────────────────────────────────────────────────────────── */
console.log("\n2. 客户端把状态真的发出去（而不是只改本地）");

/* 这里必须限定长度：不带 {0,n} 的话 `[\s\S]*?` 会一路跨到文件后面
   hello 回调里的 reportSelfStatus()，于是「切换状态不上报」这个缺陷
   也能蒙混过关 —— 断言等于没写。 */
check("applySelfStatus 会调用 reportSelfStatus",
  /function applySelfStatus\([^)]*\)\s*\{[\s\S]{0,500}?reportSelfStatus\(\);/.test(app), "");
check("reportSelfStatus 走的是 relay.sendStatus",
  /function reportSelfStatus\(\)[\s\S]{0,240}?relay\.sendStatus\(outgoingStatus\(\)\)/.test(app), "");
check("未连接时跳过上报而不是抛错",
  /if \(!relay \|\| !relay\.isConnected \|\| !relay\.isConnected\(\)\) return;/.test(app), "");
check("hello 里用服务端状态表而不是一律按在线显示",
  /statusMap = data\.statuses \|\| \{\}/.test(app) && /statusMap\[f\.serverId\] \|\| ["']online["']/.test(app), "");
check("重连后补发自己的状态（刷新不会从「离开」变回「在线」）",
  /重连后服务端的记录已重置为默认[\s\S]{0,160}?reportSelfStatus\(\);/.test(app), "");
check("presence 回调接收并使用第三个参数 status",
  /onPresence\(async \(userId, online, status\)/.test(app) && /status \|\| ["']online["']/.test(app), "");
check("注册了 onStatus 处理器",
  /relay\.onStatus\(async \(userId, status\)/.test(app), "");
check("onStatus 会刷新好友列表与会话头部",
  /relay\.onStatus\(async \(userId, status\)[\s\S]{0,500}?renderFriends\(searchQuery\);[\s\S]{0,60}?renderInfo\(\);/.test(app), "");
check("「在线状态可见」关掉时按隐身上报",
  /getPref\(["']showOnline["']\) === false \? ["']invisible["']/.test(app), "");
check("切换「在线状态可见」会立刻上报",
  /key === ["']showOnline["']\)\s*\{[\s\S]{0,120}?reportSelfStatus\(\)/.test(app), "");

check("relay-client 注册了 status 事件",
  /status: \[\],/.test(relayClient) && /case ["']status["']: this\._emit\(["']status["']/.test(relayClient), "");
check("relay-client 的 presence 透传 status",
  /this\._emit\(["']presence["'], envelope\.userId, envelope\.online, envelope\.status\)/.test(relayClient), "");
check("relay-client 提供 sendStatus（不带 to，由服务端广播）",
  /sendStatus\(status\) \{ return this\._send\(\{ type: ["']status["'], status \}\); \}/.test(relayClient), "");

/* ──────────────────────────────────────────────────────────
   3. 展示口径：隐身对别人必须是离线
   —— 这一段跑真实代码，不是查字符串
   ────────────────────────────────────────────────────────── */
console.log("\n3. 展示口径（执行 app.js 里的真实函数）");

const statusViewSrc = extractTopLevelFn(app, "statusView");
const outgoingSrc = extractTopLevelFn(app, "outgoingStatus");
const avatarSrc = extractTopLevelFn(app, "avatarStatusClass");
const viewConstSrc = app.match(/const STATUS_VIEW = \{[\s\S]*?\n\};/);

check("能从 app.js 抽出 statusView / outgoingStatus / avatarStatusClass",
  !!(statusViewSrc && outgoingSrc && avatarSrc && viewConstSrc), "");

if (statusViewSrc && outgoingSrc && avatarSrc && viewConstSrc) {
  const build = (showOnline, selfStatus) =>
    new Function("getPref", "localStorage", `${viewConstSrc[0]}\n${statusViewSrc}\n${outgoingSrc}\n${avatarSrc}\nreturn { statusView, outgoingStatus, avatarStatusClass };`)
    (() => showOnline, { getItem: (k) => (k === "habitat_self_status" ? selfStatus : null) });

  const api = build(true, "away");
  check("在线 → 在线", api.statusView({ online: true, status: "online" }).label === "在线", "");
  check("离开 → 离开", api.statusView({ online: true, status: "away" }).label === "离开", "");
  check("隐身 → 对别人显示离线", api.statusView({ online: true, status: "invisible" }).label === "离线", "");
  check("隐身的圆点是离线灰", api.statusView({ online: true, status: "invisible" }).cls === "is-offline", "");
  check("没连上时无论选什么都显示离线", api.statusView({ online: false, status: "away" }).label === "离线", "");
  check("好友头像：离开给琥珀点", api.avatarStatusClass({ online: true, status: "away" }) === "avatar-status is-away", "");
  check("好友头像：隐身不给点", api.avatarStatusClass({ online: true, status: "invisible" }) === "", "");
  check("好友头像：离线不给点", api.avatarStatusClass({ online: false, status: "online" }) === "", "");

  check("上报值 = 本地自选状态", build(true, "away").outgoingStatus() === "away", "");
  check("关掉「在线状态可见」后上报 invisible", build(false, "away").outgoingStatus() === "invisible", "");
}

/* ──────────────────────────────────────────────────────────
   4. HSTS：让浏览器第二次起直接走 https
   ────────────────────────────────────────────────────────── */
console.log("\n4. HTTPS 直达（消除每次导航的 http → 302 往返）");

/* HSTS 曾经只在「应用自己开了 TLS」时下发，导致 nginx 终结 TLS 的部署
   （TLS_ENABLED 恒为 false）一次都不下发，每个用户每次访问都白付一个
   http → 301 → https 往返。现在按**这个请求实际是不是 https** 判断，
   三条取或：应用自己开 TLS / X-Forwarded-Proto 是 https / IS_PROD 兜底。
   （宝塔生成的 nginx 配置就漏了 X-Forwarded-Proto，所以第三条兜底不能省。） */
check("HSTS 按「请求实际是不是 https」下发（含反代与生产环境兜底）",
  /res\.setHeader\(["']Strict-Transport-Security["']/.test(server) &&
  /CONFIG\.TLS_ENABLED \|\| CONFIG\.IS_PROD \|\| req\.headers\[["']x-forwarded-proto["']\] === ["']https["']/.test(server), "");
check("HSTS 有效期可配置（默认一天，既够用又不会把自己锁死）",
  /HSTS_MAX_AGE\s*=\s*num\(process\.env\.HSTS_MAX_AGE,\s*86400\)/.test(config), "");
check("设为 0 可以关闭 HSTS（便于 http 抓包调试）",
  /CONFIG\.HSTS_MAX_AGE > 0/.test(server), "");
check("明文访问仍然 302 到 https（第一次来的人不会撞墙）",
  /toHttpsRedirect/.test(server) && /createProtocolMultiplexer/.test(server), "");

/* ──────────────────────────────────────────────────────────
   5. 真实两端往返：切了状态，对方到底收不收得到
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

/**
 * 真调一次 _scheduleReconnect。
 *
 * 静态断言只能看形状，看不出「事件注册了却从来没发」——
 * 就像 link-indicator.is-connecting 这个态：CSS、HTML 都齐了，
 * 唯独重连时没人把它点亮，于是断线后一直红着。
 */
async function reconnectIndicatorTest() {
  console.log("\n8. 重连事件真的会发出去（jsdom 跑真实 RelayClient）");
  let dom;
  try {
    const { JSDOM, VirtualConsole } = require("jsdom");
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "https://localhost/",
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole: new VirtualConsole(),
    });
    const { window } = dom;
    new window.Function(`${readSrc("public/relay-client.js")}\n;window.RelayClient = RelayClient;`).call(window);
    const client = new window.RelayClient("wss://localhost/relay");

    let fired = 0;
    client.onReconnecting(() => { fired += 1; });
    client._scheduleReconnect();
    check("安排重试时会通知界面", fired === 1, `fired=${fired}`);
    check("确实排上了重试定时器", !!client.reconnectTimer, "");
    client._clearReconnect(); // 用客户端自己的清理，免得 1.5s 后真去连

    /* 主动登出后必须闭嘴，否则界面会说「正在重连」而其实不会再连 */
    client.manuallyClosed = true;
    client._scheduleReconnect();
    check("主动登出时不会发 reconnecting（不假装重连）", fired === 1, `fired=${fired}`);
    check("主动登出时也不排定时器", !client.reconnectTimer, "");
  } catch (error) {
    failed += 1;
    console.log(`   ✗ 重连事件运行时验证异常: ${error.message}`);
  } finally {
    try { dom?.window.close(); } catch { /* 忽略 */ }
  }
}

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

/* ── 7. 断线重连期间指示灯要说真话（静态） ── */
console.log("\n7. 重连期间指示灯不能停在红色「离线」");
{
  const relaySrc = readSrc("public/relay-client.js");
  const appSrc = readSrc("public/app.js");
  const cssSrc = readSrc("public/styles.css");
  const htmlSrc = readSrc("public/index.html");

  check("relay-client 注册了 reconnecting 事件", /reconnecting:\s*\[\]/.test(relaySrc), "");
  check("提供了 onReconnecting 订阅入口", /onReconnecting\(fn\)\s*\{\s*return this\.on\("reconnecting"/.test(relaySrc), "");

  /* 终点必须从起点之后找：`_clearReconnect()` 在 disconnect() 里就有调用点，
     从文件头 indexOf 会定位到那个调用点（在定义之前），切出空串。 */
  const schedStart = relaySrc.indexOf("_scheduleReconnect() {");
  const sched = relaySrc.slice(schedStart, relaySrc.indexOf("_clearReconnect()", schedStart));
  check("_scheduleReconnect 会 emit reconnecting", /_emit\("reconnecting"/.test(sched), "");
  /* 顺序不能反：先挡掉「已在重试 / 已主动登出」，再通知界面。
     反过来写的话，用户刚点登出就会看到「重新连接中…」。 */
  const guardAt = sched.indexOf("manuallyClosed) return");
  const emitAt = sched.indexOf('_emit("reconnecting"');
  check("emit 发生在 manuallyClosed 判断之后（主动登出不会假装重连）",
    guardAt >= 0 && emitAt > guardAt, `guard@${guardAt} emit@${emitAt}`);

  check("app.js 订阅了 onReconnecting", /onReconnecting\(/.test(appSrc), "");
  check("订阅里把指示灯切回 is-connecting",
    /onReconnecting[\s\S]{0,300}?is-connecting/.test(appSrc), "");
  check("CSS 里确实有这个态的样式（不是新造一个没人认的类）",
    /\.link-indicator\.is-connecting/.test(cssSrc), "");
  check("HTML 初始态就用了 is-connecting（说明是既有设计）",
    /class="link-indicator is-connecting"/.test(htmlSrc), "");
}

const USER_A = "verify_status_a";
const USER_B = "verify_status_b";
const USER_C = "verify_status_c";
const PWD = "chat123456";

/**
 * 真实点击：用 jsdom 加载 index.html + app.js，真的去点一下「离开」。
 *
 * 为什么不能只靠源码正则：上一轮「图片放大后关不掉」就是
 * HTML 里写着 data-action、JS 里却没有对应分支 —— 按钮看着在，点了没反应。
 * 这种「静默失效」只有真的点一下才会暴露。
 */
async function domClickTest() {
  console.log("\n6. 真实点击（jsdom 加载 index.html + app.js）");
  let dom;
  try {
    const { JSDOM, VirtualConsole } = require("jsdom");
    const html = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
    const virtualConsole = new VirtualConsole();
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
      },
    });
    const { window } = dom;
    for (const f of ["relay-client.js", "app.js"]) {
      new window.Function(readSrc(`public/${f}`)).call(window);
    }
    await sleep(300);
    window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
    await sleep(400);

    check("初始显示为「在线」", window.document.querySelector("#self-status-text")?.textContent === "在线",
      window.document.querySelector("#self-status-text")?.textContent || "缺失");

    const awayBtn = window.document.querySelector('[data-status="away"]');
    check("状态菜单里有「离开」这一项", !!awayBtn, "");
    if (!awayBtn) return;

    awayBtn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await sleep(200);

    const text = window.document.querySelector("#self-status-text")?.textContent;
    const dot = window.document.querySelector("#self-status-dot")?.className || "";
    const saved = window.localStorage.getItem("habitat_self_status");
    check("点击后顶部按钮真的变成「离开」", text === "离开", `实际=${text}`);
    check("圆点样式换成 is-away", dot.includes("is-away"), dot);
    check("已写入 localStorage（刷新后能还原）", saved === "away", `实际=${saved}`);
  } catch (error) {
    failed += 1;
    console.log(`   ✗ jsdom 点击测试异常: ${error.message}`);
  } finally {
    try { dom?.window.close(); } catch { /* 忽略 */ }
  }
}

(async () => {
  let a, b, c;
  try {
    const target = await resolveTarget();
    BASE = target.base;
    WS_BASE = BASE.replace(/^http/, "ws");

    const accA = await ensureAccount(USER_A, PWD, "状态甲");
    const accB = await ensureAccount(USER_B, PWD, "状态乙");
    const accC = await ensureAccount(USER_C, PWD, "状态丙");

    /* ⚠️ /api/users 现在**只返回好友**（隐私修复）。
       不先建立好友关系的话，下面「好友列表接口里 A 的状态已是 away」那条
       会报「未找到」—— 看起来像状态同步坏了，其实只是他们还不是好友。
       这里让 A 和 B 成为好友。
       （accept 那条必须传个 body，否则辅助函数会当成 GET。） */
    await api("/api/friends/requests", { query: accB.user.code }, accA.token);
    await api(`/api/friends/requests/${accA.user.id}/accept`, {}, accB.token);

    console.log("\n5. 真实两端往返");
    console.log(`   目标: ${BASE}`);

    a = await connect(accA.token);
    b = await connect(accB.token);
    const idA = a.hello.user.id;
    const idB = b.hello.user.id;

    const gotPresence = await waitFor(() => of(a, "presence").some((m) => m.userId === idB && m.online === true));
    check("B 上线时 A 收到 presence", gotPresence, "");
    const presenceFrame = of(a, "presence").find((m) => m.userId === idB);
    check("presence 帧里带 status 字段", presenceFrame && presenceFrame.status === "online",
      presenceFrame ? `status=${presenceFrame.status}` : "缺帧");

    /* 核心：A 切到「离开」，B 必须立刻收到 —— 这正是原来收不到的那一帧 */
    send(a, { type: "status", status: "away" });
    const gotAway = await waitFor(() => of(b, "status").some((m) => m.userId === idA && m.status === "away"));
    check("A 切「离开」后 B 立刻收到 status 帧", gotAway, "");

    const listForB = await api("/api/users", null, accB.token);
    const aInList = (listForB.data.users || []).find((u) => u.id === idA);
    check("好友列表接口里 A 的状态已是 away", aInList && aInList.status === "away",
      aInList ? `status=${aInList.status}` : "未找到");

    /* 新上线的人要在 hello 里就拿到别人的状态，而不是等对方下次切换 */
    c = await connect(accC.token);
    check("新人 hello 里带着已在线者的状态表",
      c.hello.statuses && c.hello.statuses[idA] === "away",
      c.hello.statuses ? `A=${c.hello.statuses[idA]}` : "无 statuses");
    if (c && c.ws.readyState === 1) c.ws.close();

    /* 非法值必须被拒，且不能污染其他人 */
    const before = of(b, "status").length;
    send(a, { type: "status", status: "super-online" });
    const gotReject = await waitFor(() => of(a, "error").some((m) => m.code === "BAD_STATUS"));
    check("非法状态被服务端拒绝并回 BAD_STATUS", gotReject, "");
    await sleep(300);
    check("非法状态不会广播给别人", of(b, "status").length === before, "");

    /* 隐身 */
    send(a, { type: "status", status: "invisible" });
    const gotInvisible = await waitFor(() => of(b, "status").some((m) => m.userId === idA && m.status === "invisible"));
    check("A 切「隐身」后 B 也能收到", gotInvisible, "");

    /* 下线 */
    if (b.ws.readyState === 1) b.ws.close();
    const gotOffline = await waitFor(() => of(a, "presence").some((m) => m.userId === idB && m.online === false));
    check("B 下线后 A 收到 offline presence", gotOffline, "");
    const offFrame = of(a, "presence").filter((m) => m.userId === idB).pop();
    check("下线 presence 的 status 是 offline", offFrame && offFrame.status === "offline",
      offFrame ? `status=${offFrame.status}` : "缺帧");
    b = null;

    /* HSTS：真机上确认头确实下发了 */
    if (BASE.startsWith("https://")) {
      const res = await fetch(`${BASE}/`, { method: "GET" });
      const hsts = res.headers.get("strict-transport-security") || "";
      check("HTTPS 响应确实带 Strict-Transport-Security", /max-age=\d+/.test(hsts), hsts);
    } else {
      check("当前是 http 环境，跳过 HSTS 实测（未开 TLS 本就不该下发）", true, "");
    }
  } catch (error) {
    failed += 1;
    console.log(`   ✗ 运行时验证异常: ${error.message}`);
  } finally {
    for (const s of [a, b, c]) {
      try { if (s && s.ws.readyState === 1) s.ws.close(); } catch { /* 忽略 */ }
    }
    /* KEEP_USERS=1 用于「连续跑很多次」的场景（比如缺陷注入回归）：
       反复注册会撞上 authLimiter，把限流伪装成功能失败。 */
    if (!process.env.KEEP_USERS) cleanupTestUsers(USER_A, USER_B, USER_C);
  }

  await domClickTest();
  await reconnectIndicatorTest();

  console.log(`\n═══ 状态同步验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  process.exit(failed === 0 ? 0 : 1);
})();

/**
 * 端到端收发消息的客户端验证。
 *
 * 针对用户反馈：「即使看得到在线也做不到对话」——
 * presence（在线状态）能收到，但消息发不出去 / 收不到。
 *
 * 这两条是**完全独立**的代码路径：
 *   - presence 走 relay.onPresence / onHello
 *   - 消息走 relay.onMessage → decryptFrom → appendIncoming
 * 所以「看得到在线」不代表消息链路是通的，必须单独验证。
 *
 * 用法：node verify-chat-flow.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

let pass = 0, fail = 0;
const check = (n, ok, d) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${n}${d ? "  " + d : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${n}${d ? "  " + d : ""}`); fail++; }
};

const appSrc = fs.readFileSync(path.join(__dirname, "public", "app.js"), "utf8");
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
const appCode = stripComments(appSrc);

(async () => {
  console.log("\n═══ 收发消息链路验证 ═══\n");

  /* ── 1. 收消息不能因为「会话不存在」就丢弃 ── */
  console.log("1. 收到消息的处理路径");

  /* 把 onMessage 回调体抽出来看：它必须允许「会话尚不存在」这种情况。
     真实场景：新设备 / 清缓存后第一次收到对方消息，
     conversations 里还没有该好友的条目。 */
  const onMsgIdx = appCode.indexOf("relay.onMessage(");
  const onMsgBlock = onMsgIdx > -1
    ? appCode.slice(onMsgIdx, appCode.indexOf("relay.onKeyExchange(", onMsgIdx))
    : "";

  check("找到 onMessage 回调", onMsgBlock.length > 0, "");

  /* 关键断言：不能有「会话不存在就 return」这种提前退出 */
  const earlyReturn = /if\s*\(\s*!conversations\[key\]\s*\)\s*return/.test(onMsgBlock);
  check("收到消息时不因「会话不存在」而提前丢弃",
    !earlyReturn,
    earlyReturn ? "存在 if (!conversations[key]) return;" : "");
  check("收到消息会调用 appendIncoming 落库",
    /appendIncoming\s*\(/.test(onMsgBlock), "");

  /* appendIncoming 自身要有「会话不存在则创建」的兜底 */
  const appendIdx = appCode.indexOf("async function appendIncoming");
  const appendBlock = appCode.slice(appendIdx, appendIdx + 400);
  check("appendIncoming 会为不存在的会话自动建档",
    /if\s*\(\s*!conversations\[key\]\s*\)\s*conversations\[key\]\s*=/.test(appendBlock), "");

  /* ── 2. 发消息的密钥交换不能永久卡住 ── */
  console.log("\n2. 发送路径的密钥交换");

  const sendRemoteIdx = appCode.indexOf("async function sendRemoteText");
  const sendRemoteBlock = appCode.slice(sendRemoteIdx, sendRemoteIdx + 700);
  check("无会话密钥时会先入待发队列",
    /pendingOutbound/.test(sendRemoteBlock), "");
  check("无会话密钥时会主动发起 key-exchange",
    /sendSignal\(\s*["']key-exchange["']/.test(sendRemoteBlock), "");

  /* 对方上线时应当补发公钥。
     曾经的问题：用 keySentTo 做了「每个会话只发一次」的去重，
     导致先上线的一方永远不会再向后来上线的对方发公钥，
     双方的密钥交换就此卡死 —— 消息一直躺在 pendingOutbound 里。 */
  const presenceIdx = appCode.indexOf("relay.onPresence(");
  /* ⚠️ 这个窗口不能太小。
     onPresence 回调里现在**先**处理「对方离线时自动挂断通话」（见 app.js），
     key-exchange 被推到 1600+ 字符处 —— 窗口只有 800 时会误报
     「上线时不发公钥」，而代码其实好好的。
     固定长度窗口每次插代码都要重新调，所以给足余量（2400）。 */
  const presenceBlock = presenceIdx > -1
    ? appCode.slice(presenceIdx, presenceIdx + 2400)
    : "";
  check("找到 onPresence 回调", presenceBlock.length > 0, "");
  const hasKeyHandshakeOnPresence =
    /key-exchange/.test(presenceBlock);
  check("对方上线时会（补）发公钥，保证握手能完成",
    hasKeyHandshakeOnPresence,
    hasKeyHandshakeOnPresence ? "" : "上线时未发起 key-exchange，握手可能永久卡住");

  /* ── 3. 默认会话选中项不能指向不存在的好友 ── */
  console.log("\n3. 初始状态");
  const activeIdDecl = (appCode.match(/let activeId\s*=\s*([^;]+);/) || [])[1] || "";
  check("activeId 初值为 null（而非写死的示例好友名）",
    /^null$/.test(activeIdDecl.trim()),
    `实际 ${activeIdDecl.trim()}`);
  check("activeId 为 null 时发消息有兜底（不会静默失败）",
    /if\s*\(\s*!activeId\s*\)/.test(appCode) || /!friend\)\s*\{[\s\S]{0,120}showToast/.test(appCode),
    "");

  /* ── 4. 运行时：走真实 DOM 交互 ──
     app.js 整个包在 DOMContentLoaded 里，内部变量不挂 window，
     所以从外部 eval 取不到。改为通过真实 DOM 事件驱动，
     断言「界面有反应」——这也更贴近用户实际遇到的场景。 */
  console.log("\n4. 运行时交互（jsdom）");

  const html = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
  const virtualConsole = new VirtualConsole();
  const jsErrors = [];
  virtualConsole.on("jsdomError", (e) => jsErrors.push(e.message));

  const dom = new JSDOM(html, {
    url: "http://localhost:3101", // port-check: fixture (jsdom 文档地址)
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;

  /* 补齐 jsdom 缺失的 API */
  window.matchMedia = window.matchMedia || ((q) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  }));
  if (!window.crypto) window.crypto = {};
  if (!window.crypto.getRandomValues) {
    window.crypto.getRandomValues = (arr) => { for (let i = 0; i < arr.length; i++) arr[i] = (i * 7 + 13) & 255; return arr; };
  }
  /* jsdom 不提供 WebCrypto 的 subtle，需要补一个可用的替身。
     只关心「调用链是否走得通」，不验证密码学正确性。 */
  if (!window.crypto.subtle) {
    const fakeSub = {
      async generateKey() { return { privateKey: { k: "priv" }, publicKey: { k: "pub" } }; },
      async exportKey() { return new Uint8Array([1, 2, 3, 4]).buffer; },
      async importKey() { return { k: "peerpub" }; },
      async deriveKey() { return { k: "secret" }; },
      async encrypt(_alg, _key, data) { return new Uint8Array(data).buffer; },
      async decrypt(_alg, _key, data) { return new Uint8Array(data).buffer; },
    };
    Object.defineProperty(window.crypto, "subtle", { value: fakeSub, writable: true, configurable: true });
  }

  /* 拦下所有网络请求，返回可控数据。
     注意 /api/me 必须带 wsUrl —— 自动登录时 app.js 靠 applyServerConfig(me)
     拿到中继地址；真实服务端确实会返回该字段（见 server.js 的 /api/me）。
     stub 若漏掉它，客户端就拿不到地址、静默连不上，
     会把测试引向「连接逻辑坏了」的错误结论。 */
  const friendsPayload = {
    users: [
      { id: "srv-bob", username: "bob", displayName: "鲍勃", avatar: "鲍", bio: "", avatarColor: "", online: true },
    ],
    total: 1,
  };
  window.fetch = async (url) => {
    const u = String(url);
    let body = {};
    if (u.includes("/api/users")) body = friendsPayload;
    else if (u.includes("/api/me")) body = {
      user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" },
      wsUrl: "ws://localhost:3101/relay", // port-check: fixture
      iceServers: [],
    };
    else if (u.includes("/api/ws-ticket")) body = { ticket: "t", expiresIn: 1000 };
    else if (u.includes("/api/health")) body = { status: "ok" };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  /* 记录前端发出的每一帧，供断言检查。
     注意几个必须还原的真实细节：
     1) 静态常量要齐（真实浏览器一定有，实现也曾依赖过 WebSocket.OPEN）
     2) 连接建立后服务端会先下发 hello，relay.connect() 的 Promise
        只有在收到 hello 后才 resolve（见 relay-client.js）。
        因此 stub 必须补发 hello，否则连接永远处于「未就绪」，
        后续所有发送都会走「当前离线」分支——测不出真实问题。
     3) 用 onopen/onmessage 属性（实现里用的是这两个属性，不是 addEventListener） */
  window.__sent = [];
  window.WebSocket = class {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      window.__ws = this;
      /* 必须延后到「调用方已经挂好 onopen/onmessage」之后才能触发。
         connect() 的写法是 new WebSocket(url) 之后才赋值 onopen/onmessage，
         若在构造器里同步触发，回调还不存在，hello 就丢了。 */
      setTimeout(() => {
        this.readyState = 1;
        this.onopen?.({});
        this.onmessage?.({
          data: JSON.stringify({
            type: "hello",
            user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" },
            onlineUsers: ["srv-bob"],
            iceServers: [],
          }),
        });
      }, 10);
    }
    send(data) { try { window.__sent.push(JSON.parse(data)); } catch { window.__sent.push(data); } }
    close() { this.readyState = 3; }
    addEventListener() {} removeEventListener() {}
  };
  window.WebSocket.CONNECTING = 0;
  window.WebSocket.OPEN = 1;
  window.WebSocket.CLOSING = 2;
  window.WebSocket.CLOSED = 3;

  window.localStorage.clear();
  window.localStorage.setItem("habitat_token", "fake-token");
  window.localStorage.setItem("habitat_user", JSON.stringify({
    id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱",
  }));

  /* 手动派发 DOMContentLoaded，让 app.js 跑起来。
     注意加载顺序必须与 index.html 一致：relay-client.js 先于 app.js，
     否则 app.js 里 new RelayClient(...) 会抛 ReferenceError，
     被它自己的 try/catch 吞掉，表现为「界面正常但中继从未连接」。 */
  const relaySrc = fs.readFileSync(path.join(__dirname, "public", "relay-client.js"), "utf8");
  const relayScript = window.document.createElement("script");
  relayScript.textContent = relaySrc;
  window.document.head.appendChild(relayScript);

  const script = window.document.createElement("script");
  script.textContent = appSrc;
  window.document.head.appendChild(script);
  window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));

  await new Promise((r) => setTimeout(r, 400));

  check("应用在 jsdom 中完成初始化（无致命错误）",
    jsErrors.filter((e) => !/Not implemented|Could not parse CSS/i.test(e)).length === 0,
    jsErrors.filter((e) => !/Not implemented|Could not parse CSS/i.test(e))[0] || "");

  /* 好友列表应渲染出 bob */
  const friendItems = window.document.querySelectorAll("[data-friend]");
  check("好友列表渲染出 1 位联系人", friendItems.length === 1,
    `实际 ${friendItems.length} 个 [data-friend]`);

  if (friendItems.length) {
    /* 模拟点击好友 —— 这正是用户抱怨「聊不了」时做的第一个动作 */
    friendItems[0].dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));

    check("点击好友后该会话被选中（出现 active 态）",
      !!window.document.querySelector("[data-friend].is-active"),
      "");

    /* 输入并发送 */
    const input = window.document.getElementById("message-input");
    check("输入框存在", !!input, "");
    if (input) {
      input.value = "你好，这是一条测试消息";
      /* 回车发送（enterSend 默认开启） */
      input.dispatchEvent(new window.KeyboardEvent("keydown", {
        key: "Enter", bubbles: true, cancelable: true,
      }));
      await new Promise((r) => setTimeout(r, 300));

      const textFrames = window.__sent.filter((f) => f?.type === "message");
      const signalFrames = window.__sent.filter((f) => f?.type === "key-exchange");
      /* 首次发送时双方还没交换密钥，正确行为是发 key-exchange 并排队，
         而不是直接发密文。两种情况都说明「链路动了」。 */
      check("发送后向服务端发出了帧（key-exchange 或 message）",
        signalFrames.length > 0 || textFrames.length > 0,
        `key-exchange=${signalFrames.length} message=${textFrames.length}`);
      check("发送的消息指向正确的好友（srv-bob）",
        [...signalFrames, ...textFrames].every((f) => f.to === "srv-bob"),
        [...signalFrames, ...textFrames].map((f) => f.to).join(",") || "无");
      check("消息出现在对话区（本地已渲染）",
        (window.document.querySelector("#message-list")?.textContent || "")
          .includes("你好，这是一条测试消息"),
        "");
    }
  }

  /* 模拟对方上线 → 应触发公钥补发（修复的正是这个握手卡死问题） */
  const beforeCount = window.__sent.length;
  window.__ws?.onmessage?.({
    data: JSON.stringify({ type: "presence", userId: "srv-bob", online: true }),
  });
  await new Promise((r) => setTimeout(r, 300));
  const kxAfter = window.__sent.slice(beforeCount).filter((f) => f?.type === "key-exchange");
  check("对方上线时补发公钥（修复握手卡死）",
    kxAfter.length > 0,
    kxAfter.length ? `发出 ${kxAfter.length} 帧` : "未补发，握手会卡死");

  /* 模拟收到对方消息 —— 会话不存在时也必须能落库显示 */
  window.__ws?.onmessage?.({
    data: JSON.stringify({
      type: "message", from: "srv-bob", to: "srv-alice",
      payload: { ct: "AAAA", iv: "AAAA", spk: "AAAA" },
    }),
  });
  await new Promise((r) => setTimeout(r, 300));
  const chatText = window.document.querySelector("#message-list")?.textContent || "";
  check("收到消息后对话区有内容（不再静默丢弃）",
    chatText.length > 0,
    chatText.length ? "已渲染" : "对话区为空，消息被丢弃");

  if (jsErrors.length) {
    console.log(`   （jsdom 报告 ${jsErrors.length} 条脚本消息，通常为 jsdom 缺失 API 所致，非本次断言目标）`);
  }

  console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e.message);
  process.exit(1);
});

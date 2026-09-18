/**
 * 指示灯运行时验证（重连 / 正在输入）
 *
 * 为什么单独开一个套件：
 * 这两个指示灯此前只测到「中继层把事件发出去」为止 ——
 * verify-status-sync 断言了 _scheduleReconnect 会 emit，
 * verify-silent-failures 断言了 onTyping 里有 serverId→本地 key 的映射。
 * **但「app.js 收到事件后到底有没有改 DOM」没人守。**
 *
 * 这不是假想的缺口，两个都是真修过的问题：
 * - is-connecting：CSS 和 HTML 初始态都齐了，唯独重连时没人切过去，
 *   断线后一直红着。静态断言当时看着是全绿的。
 * - typing-indicator：onTyping 拿 serverId 直接比 activeId（本地 key），
 *   永远不相等 —— 事件到了、处理器跑了、界面纹丝不动。
 *
 * 所以这里在 jsdom 里跑真实 app.js，拿到它内部那个 relay 实例，
 * 真 emit 一次，然后数 DOM。事件发出去 ≠ 界面有反应。
 *
 * 用法：node verify-indicators.js
 */

const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const PUBLIC_DIR = path.join(__dirname, "public");

let passed = 0;
let failed = 0;

function check(label, ok, detail = "") {
  if (ok) { passed += 1; console.log(`   ✓ ${label}${detail ? `  ${detail}` : ""}`); }
  else { failed += 1; console.log(`   ✗ ${label}${detail ? `  ${detail}` : ""}`); }
}

const readSrc = (name) => fs.readFileSync(path.join(PUBLIC_DIR, name), "utf8");

(async () => {
  console.log("\n═══ 指示灯运行时验证（重连 / 正在输入）═══\n");

  const html = readSrc("index.html");
  const css = readSrc("styles.css");
  const appRaw = readSrc("app.js");

  /* ── 1. 静态：节点与样式都在（JS 切了类得有人认） ── */
  console.log("1. 目标节点与样式");
  check("存在 #link-indicator / #link-text", /id="link-indicator"/.test(html) && /id="link-text"/.test(html), "");
  check("存在 #typing-indicator", /id="typing-indicator"/.test(html), "");
  /* .is-connecting 若没有样式，JS 切了类也看不出差别 —— 死样式的反方向 */
  check("CSS 认 .link-indicator.is-connecting", /\.link-indicator\.is-connecting/.test(css), "");
  check("CSS 认 .typing-indicator.is-visible", /\.typing-indicator\.is-visible/.test(css), "");

  /* ── 2. 运行时：驱动真实 relay 实例 ── */
  console.log("\n2. 运行时（jsdom 跑真实 app.js）");

  const virtualConsole = new VirtualConsole();
  const jsErrors = [];
  virtualConsole.on("jsdomError", (e) => jsErrors.push(e.message));

  const dom = new JSDOM(html, {
    url: "http://localhost:3101", // port-check: fixture (jsdom 文档地址)
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.indexedDB = undefined;
      window.matchMedia = window.matchMedia || ((q) => ({
        matches: false, media: q,
        addEventListener() {}, removeEventListener() {},
        addListener() {}, removeListener() {}, dispatchEvent: () => false,
      }));
      window.HTMLElement.prototype.scrollIntoView = () => {};
      if (!window.crypto) window.crypto = {};
      if (!window.crypto.getRandomValues) {
        window.crypto.getRandomValues = (arr) => { for (let i = 0; i < arr.length; i++) arr[i] = (i * 7 + 13) & 255; return arr; };
      }
      if (!window.crypto.randomUUID) window.crypto.randomUUID = () => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
      if (!window.crypto.subtle) {
        /* 只关心调用链走得通，不验证密码学正确性 */
        Object.defineProperty(window.crypto, "subtle", {
          value: {
            async generateKey() { return { privateKey: { k: "priv" }, publicKey: { k: "pub" } }; },
            async exportKey() { return new Uint8Array([1, 2, 3, 4]).buffer; },
            async importKey() { return { k: "peerpub" }; },
            async deriveKey() { return { k: "secret" }; },
            async encrypt(_a, _k, data) { return new Uint8Array(data).buffer; },
            async decrypt(_a, _k, data) { return new Uint8Array(data).buffer; },
          },
          writable: true, configurable: true,
        });
      }
    },
  });
  const { window } = dom;

  /* 拦下网络：/api/me 必须带 wsUrl，否则客户端拿不到中继地址而静默连不上 */
  window.fetch = async (url) => {
    const u = String(url);
    let body = {};
    if (u.includes("/api/users")) {
      body = { users: [{ id: "srv-bob", username: "bob", displayName: "鲍勃", avatar: "鲍", online: true }], total: 1 };
    } else if (u.includes("/api/me")) {
      body = { user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" }, wsUrl: "ws://localhost:3101/relay", iceServers: [] }; // port-check: fixture
    } else if (u.includes("/api/ws-ticket")) {
      body = { ticket: "t", expiresIn: 1000 };
    } else {
      body = { status: "ok" };
    }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  window.WebSocket = class {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      /* hello 必须延后发：connect() 是 new 之后才挂 onopen/onmessage */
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
    send() {} close() { this.readyState = 3; }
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

  /* 探针必须注入到 DOMContentLoaded 回调**内部**：
     relay / friends / activeId 都是那个回调的局部绑定，
     追加到文件末尾只会得到一堆 xxx is not defined。 */
  const PROBE = `
  window.__probe = {
    relay: () => relay,
    setState: (list, id) => { friends = list; activeId = id; },
  };
}); // DOMContentLoaded`;
  const anchor = "}); // DOMContentLoaded";
  const at = appRaw.lastIndexOf(anchor);
  const appSrc = at >= 0 ? appRaw.slice(0, at) + PROBE + appRaw.slice(at + anchor.length) : appRaw;
  check("探针已注入（能拿到 app.js 内部的 relay）", appSrc !== appRaw && at >= 0, at >= 0 ? "" : "没找到 DOMContentLoaded 结尾锚点");

  const relayScript = window.document.createElement("script");
  relayScript.textContent = readSrc("relay-client.js");
  window.document.head.appendChild(relayScript);

  const appScript = window.document.createElement("script");
  appScript.textContent = appSrc;
  window.document.head.appendChild(appScript);

  /* jsdom 自己会触发一次 DOMContentLoaded；再手动 dispatch 一次会让 app.js
     初始化两遍、委托注册两遍，状态自相抵消，伪装成产品 bug。 */
  let domReady = false;
  window.document.addEventListener("DOMContentLoaded", () => { domReady = true; });
  await new Promise((r) => setTimeout(r, 400));
  if (!domReady) window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 600));

  const relay = window.__probe?.relay?.() || null;
  check("应用在 jsdom 中初始化并建好了中继实例", !!relay,
    relay ? "" : (jsErrors.filter((e) => !/Not implemented|Could not parse CSS/i.test(e))[0] || "relay 仍为 null"));

  if (relay) {
    /* 摆两个好友：当前会话是 bob（本地 key "bob"、serverId "srv-bob"），
       另一个 carol 用来验证「不是当前会话就不该亮」。 */
    window.__probe.setState(
      [
        { id: "bob", serverId: "srv-bob", username: "bob", displayName: "鲍勃", avatar: "鲍", online: true },
        { id: "carol", serverId: "srv-carol", username: "carol", displayName: "卡罗尔", avatar: "卡", online: true },
      ],
      "bob",
    );

    console.log("\n3. 重连指示灯");
    const dot = window.document.querySelector("#link-indicator");
    const text = window.document.querySelector("#link-text");
    const before = dot ? dot.className : "";
    relay._emit("reconnecting", 1500);
    check("收到重连事件后指示灯切到 is-connecting",
      !!dot && /\bis-connecting\b/.test(dot.className), `类名 ${before} → ${dot ? dot.className : "(节点不存在)"}`);
    check("文案改成「重新连接中…」", !!text && text.textContent.includes("重新连接中"), `实际「${text ? text.textContent : ""}」`);

    console.log("\n4. 正在输入（serverId → 本地 key 的映射）");
    const typing = window.document.querySelector("#typing-indicator");
    /* 负例先行：非当前会话的人打字，不该亮 */
    relay._emit("typing", "srv-carol");
    const afterOther = !!typing && typing.classList.contains("is-visible");
    check("别人（非当前会话）打字时不显示", !afterOther, afterOther ? "错误地显示了" : "");

    relay._emit("typing", "srv-bob");
    const afterBob = !!typing && typing.classList.contains("is-visible");
    check("当前会话的人打字时显示（from 是 serverId，不是本地 key）", afterBob,
      afterBob ? "" : "事件收到了但界面没反应 —— 多半又是拿 serverId 直接比 activeId");

    console.log("\n5. 自动收起");
    await new Promise((r) => setTimeout(r, 2200));
    const afterWait = !!typing && typing.classList.contains("is-visible");
    check("2 秒后自动收起（不会一直挂着）", !afterWait, afterWait ? "超时后仍然显示" : "");
  }

  console.log("\n6. 运行时错误");
  const realErrors = jsErrors.filter((e) => !/Not implemented|Could not parse CSS|Not implemented: HTMLFormElement/i.test(e));
  check("无脚本运行时错误", realErrors.length === 0, realErrors.slice(0, 2).join(" | ") || "无");

  console.log(`\n═══ 指示灯验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  window.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e);
  process.exit(1);
});

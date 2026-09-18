/**
 * 事件 → 界面 运行时验证
 *
 * 一句话：**事件发出去 ≠ 界面有反应。**
 *
 * 这类缺口不是假想的，本项目已经踩过四次：
 * - `is-connecting`：CSS 和 HTML 初始态都齐了，唯独重连时没人切过去，
 *   断线后一直红着。当时的静态断言全绿。
 * - `typing-indicator`：onTyping 拿 serverId 直接比 activeId（本地 key），
 *   永远不相等 —— 事件到了、处理器跑了、界面纹丝不动。
 * - `onRead`：静态只断言了「有这个分支」，没人验证消息状态真会变成「已读」。
 * - `onRecall`：静态只断言了源码里出现 `is-recalled`，没人验证气泡真会变。
 *
 * 共同点：静态断言守的是**源码形状**，而故障出在"事件到达 → 界面变化"
 * 这最后一跳。中间任何一环断了，界面都不动，而静态检查对它是瞎的。
 *
 * 所以这里在 jsdom 里跑真实 app.js，拿到它内部那个 relay 实例，
 * 真 emit 一次，然后数 DOM。
 *
 * 用法：node verify-event-ui.js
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

/* HABITAT_APP_PATH：注入缺陷验证时用。
   缺陷版源码写到**临时目录**、从这里指过去，仓库里的 app.js 一个字节都不动 ——
   否则脚本被中断（超时 / 被杀）就会把仓库留在缺陷版。 */
const readSrc = (name) =>
  fs.readFileSync(
    name === "app.js" && process.env.HABITAT_APP_PATH
      ? process.env.HABITAT_APP_PATH
      : path.join(PUBLIC_DIR, name),
    "utf8",
  );

(async () => {
  console.log("\n═══ 事件 → 界面 运行时验证 ═══\n");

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

      /* ── 计时器台账 ──
         「接通后那个 45 秒计时器还在不在」不必真等 45 秒：
         记下每个 setTimeout 的 delay，clearTimeout 时注销，事后查台账即可。 */
      const nativeSet = window.setTimeout.bind(window);
      const nativeClear = window.clearTimeout.bind(window);
      window.__timers = new Map();
      window.setTimeout = (fn, delay, ...rest) => {
        const id = nativeSet(() => {
          window.__timers.delete(id);
          if (typeof fn === "function") fn();
        }, delay, ...rest);
        window.__timers.set(id, delay);
        return id;
      };
      window.clearTimeout = (id) => { window.__timers.delete(id); return nativeClear(id); };

      /* ── WebRTC 桩件 ──
         jsdom 没有 RTCPeerConnection / getUserMedia。这里只关心
         「接通后计时器有没有被撤掉」这条链路，媒体流不参与断言，
         给最小实现即可。 */
      window.RTCPeerConnection = class {
        constructor() { this.connectionState = "new"; }
        addTrack() {}
        async createOffer() { return { sdp: "stub-sdp" }; }
        async createAnswer() { return { sdp: "stub-sdp" }; }
        async setLocalDescription() {}
        async setRemoteDescription() {}
        async addIceCandidate() {}
        close() { this.connectionState = "closed"; }
        addEventListener() {} removeEventListener() {}
      };
      if (!window.navigator.mediaDevices) {
        Object.defineProperty(window.navigator, "mediaDevices", {
          value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
          configurable: true, writable: true,
        });
      }

      /* ── 提示音 / 桌面通知 的探针 ──
         这两处的**函数本身** verify-prefs-features.js 验得很细，
         但没人验过「收到消息时 app 真的去调它们」。这里记下真实调用。 */
      window.__audio = { contexts: 0, oscillators: 0, started: 0, resumed: 0 };
      window.__notes = [];
      window.AudioContext = class {
        constructor() { window.__audio.contexts += 1; this.state = "suspended"; this.currentTime = 0; this.destination = {}; }
        resume() { this.state = "running"; window.__audio.resumed += 1; return Promise.resolve(); }
        createOscillator() {
          window.__audio.oscillators += 1;
          return {
            type: "", frequency: { value: 0 },
            connect() {}, start() { window.__audio.started += 1; }, stop() {},
          };
        }
        createGain() {
          return {
            gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
          };
        }
        close() { return Promise.resolve(); }
      };
      window.Notification = class {
        constructor(title, options) { window.__notes.push({ title, options }); }
        close() {}
        static permission = "granted";
        static requestPermission() { return Promise.resolve("granted"); }
      };

      /* document.hidden 得可控：通知只在后台弹，不控制它就没法验「正看着页面时不弹」 */
      window.__hidden = false;
      Object.defineProperty(window.document, "hidden", { configurable: true, get: () => window.__hidden });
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
    /* setState 必须顺带重绘：/api/users 这个 mock 返回的是 online:true，
       app 一初始化就把头部渲染成「在线」了。只换数据不重绘的话，
       后面读到的全是**过期界面**，断言看起来通过其实是在看上一帧。
       （第 8 节的基线断言就是这么被坑了一次。） */
    setState: (list, id) => { friends = list; activeId = id; renderFriends(); renderInfo(); },
    setConversation: (key, msgs) => { conversations[key] = { id: key, messages: msgs }; },
    /* 必须是**删掉整个键**，不是设成空数组：
       「会话不存在」和「会话存在但为空」是两条不同的路径，
       被测的那句 if (!conversations[key]) 只看前者。
       第一版用 setConversation(key, []) 建了个空会话，缺陷注入后
       照样通过 —— 断言等于没写。
       （另外：这段是模板字符串内部，注释里别用反引号，会把它截断。） */
    dropConversation: (key) => { delete conversations[key]; },
    render: () => renderMessages(),
    startCall: (video) => startCall(friends.find((f) => f.id === activeId), video),
    session: () => callSession,
    appendIncoming: (key, text) => appendIncoming(key, text),
    setPref: (k, v) => setPref(k, v),
    friends: () => friends,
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
        /* online 一律 false：第 8 节要靠 presence 事件把它翻上来，
           初始若就是 true，「对方上线后显示在线」这条断言等于没测 ——
           缺陷注入后它可能照样通过。基线必须站在待测行为的**反面**。 */
        { id: "bob", serverId: "srv-bob", username: "bob", name: "鲍勃", displayName: "鲍勃", avatar: "鲍", online: false },
        { id: "carol", serverId: "srv-carol", username: "carol", name: "卡罗尔", displayName: "卡罗尔", avatar: "卡", online: false },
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

    /* 整条状态链都走一遍：已发送 → 已送达 → 已读。
       早先只测了「已送达 → 已读」，基线是手工设的 ——
       等于默认了「ack 会把它推成已送达」这半条链，而它从来没被验过。 */
    console.log("\n6. 消息状态链：已发送 → 已送达 → 已读");
    const listText = () => window.document.querySelector("#message-list")?.textContent || "";
    window.__probe.setConversation("bob", [
      { id: "m1", from: "me", text: "你好", time: "10:00", status: "已发送" },
    ]);
    window.__probe.render();
    check("基线：刚发出去是「已发送」", listText().includes("已发送"),
      listText().includes("已发送") ? "" : `实际「${listText().slice(0, 40)}」`);
    /* 负例：只认 status === "delivered"，别的回执不该推进状态 */
    relay._emit("ack", { status: "queued", id: "m1" });
    check("非 delivered 的回执不会推进状态", listText().includes("已发送"),
      listText().includes("已发送") ? "" : "被不相关的回执推进了");
    relay._emit("ack", { status: "delivered", id: "m1" });
    check("送达回执让状态变成「已送达」", listText().includes("已送达"),
      listText().includes("已送达") ? "" : `实际「${listText().slice(0, 40)}」`);
    /* 负例先行：不认识的发送方发来已读回执，不该动我这条消息 */
    relay._emit("read", { from: "srv-ghost", payload: { ids: ["m1"] } });
    check("陌生发送方的回执不会误改状态", listText().includes("已送达"),
      listText().includes("已送达") ? "" : "被不相关的回执改掉了");
    relay._emit("read", { from: "srv-bob", payload: { ids: ["m1"] } });
    check("对方回执后状态变成「已读」（from 是 serverId，不是本地 key）",
      listText().includes("已读"),
      listText().includes("已读") ? "" : "仍是「已送达」—— 多半又是 id 口径对不上");

    console.log("\n7. 撤回（对端撤回要真的把气泡换掉）");
    window.__probe.setConversation("bob", [
      { id: "m9", from: "bob", text: "这句话会被撤回", time: "10:01" },
    ]);
    window.__probe.render();
    check("基线：能看到原文", listText().includes("这句话会被撤回"),
      listText().includes("这句话会被撤回") ? "" : "原文没渲染出来");
    relay._emit("recall", { from: "srv-bob", payload: { id: "m9" } });
    const afterRecall = listText();
    check("撤回后原文消失", !afterRecall.includes("这句话会被撤回"),
      afterRecall.includes("这句话会被撤回") ? "原文还在气泡里" : "");
    check("撤回后换成撤回占位",
      afterRecall.includes("撤回了一条消息") || !!window.document.querySelector("#message-list .is-recalled"),
      afterRecall.includes("撤回了一条消息") ? "" : `实际「${afterRecall.slice(0, 40)}」`);

    /* 好友上下线：这是用户最早报的那个问题
       （「自己本端切换状态不能实时在对方更新」）的另一半 ——
       之前只验了服务端广播与本地「我」的状态，
       没验过「收到对方 presence 后好友列表真的变了」。 */
    console.log("\n8. 好友上下线");
    /* 上下线在界面上有两个落点：会话头的 #header-status（文案 + 状态点颜色），
       以及好友列表头像旁的小状态点。

       ⚠️ 别拿好友项那行文字判上下线 —— 它是 `friend.preview || statusView().label`，
       **消息预览优先于状态**。上面第 7 节刚把预览写成「对方撤回了一条消息」，
       于是那行永远显示预览，断言必然假失败。第一版就栽在这。 */
    const headerText = () =>
      (window.document.querySelector("#header-status")?.textContent || "").trim();
    const bobDot = () =>
      window.document.querySelector('#friend-list [data-friend="bob"] .avatar')?.className || "";

    /* 先钉住基线：没收到 presence 之前是「离线」。
       少了这条，后面「上线后显示在线」可能是碰巧蒙对的。 */
    const baseOffline = headerText().includes("离线") || headerText() === "";
    check("基线：未收到上下线事件前不显示「在线」", baseOffline, `实际「${headerText()}」`);

    relay._emit("presence", "srv-bob", true, "online");
    const onlineOk = headerText().includes("在线");
    check("对方上线后会话头显示「在线」", onlineOk, onlineOk ? "" : `实际「${headerText()}」`);
    const dotOn = /\bavatar-status\b/.test(bobDot());
    check("好友列表头像亮起状态点", dotOn, dotOn ? "" : `实际「${bobDot()}」`);

    /* 负例：不认识的人上下线，不该影响我这个好友 */
    relay._emit("presence", "srv-ghost", false);
    const ghostOk = headerText().includes("在线");
    check("无关人员的上下线不会影响已知好友", ghostOk, ghostOk ? "" : "被不相干的人改掉了");

    relay._emit("presence", "srv-bob", false);
    const offlineOk = headerText().includes("离线");
    check("对方下线后会话头显示「离线」", offlineOk, offlineOk ? "" : `实际「${headerText()}」`);
    const dotOff = !/\bavatar-status\b/.test(bobDot());
    check("好友列表头像的状态点熄灭", dotOff, dotOff ? "" : `实际「${bobDot()}」`);

    /* 来电界面此前**一个测试都没碰过** —— 对方拨号、这边必须弹出接听界面。
       这条链路断了的表现就是「对方说打给你了，你这边毫无反应」。 */
    console.log("\n9. 来电界面");
    const backdrop = window.document.querySelector("#incoming-backdrop");
    check("基线：来电弹窗初始是收起的", !!backdrop && backdrop.hidden === true,
      backdrop ? `hidden=${backdrop.hidden}` : "节点不存在");
    relay._emit("callOffer", { from: "srv-bob", payload: { video: true } });
    check("对方拨号后弹出接听界面", !!backdrop && backdrop.hidden === false,
      backdrop && backdrop.hidden === false ? "" : "弹窗没出来");
    check("来电人显示的是好友名字",
      (window.document.querySelector("#incoming-name")?.textContent || "").includes("鲍勃"),
      `实际「${window.document.querySelector("#incoming-name")?.textContent || ""}」`);
    check("区分视频 / 语音（payload.video）",
      (window.document.querySelector("#incoming-type")?.textContent || "").includes("视频"),
      `实际「${window.document.querySelector("#incoming-type")?.textContent || ""}」`);

    /* 负例：别人的挂断不该收掉我正在看的来电 */
    relay._emit("callEnd", { from: "srv-carol", payload: {} });
    /* detail 必须随 ok 变 —— 传固定字符串会在测试**通过**时
       也打印失败文案，看着像挂了（verify-mobile.js 上栽过一次） */
    const stillOpen = !!backdrop && backdrop.hidden === false;
    check("无关人员的挂断不会收起来电界面", stillOpen, stillOpen ? "" : "被不相干的人挂断了");
    relay._emit("callEnd", { from: "srv-bob", payload: {} });
    check("对方取消后来电界面收起", !!backdrop && backdrop.hidden === true,
      backdrop && backdrop.hidden === true ? "" : "对方取消了但界面还挂着");

    /* 「打着打着突然断了」的正面防线。
       verify-file-transfer.js 里那 6 条是正则扫源码 —— 只能证明 connected
       分支的**文本里**出现过 `clearTimeout(ringTimer)`，证明不了运行时那个
       45 秒计时器真的没了（比如分支没走到、或 ringTimer 被提前改过）。
       这里在 jsdom 里真建一次通话、真触发一次 connected，然后查计时器台账。 */
    console.log("\n10. 通话接通后不会自己挂断");
    await window.__probe.startCall(false);
    const sess = window.__probe.session();
    check("拨号后建起通话会话", !!sess,
      sess ? "" : "callSession 仍为 null（WebRTC 桩件没撑住？）");
    const ringPending = () => [...window.__timers.values()].filter((d) => d === 45000).length;
    const ringBefore = ringPending();
    check("呼叫阶段挂着一个 45 秒的「无人接听」计时器", ringBefore > 0,
      ringBefore > 0 ? "" : "没有 45 秒计时器 —— 后面那条断言就成了空转");
    if (sess?.pc) {
      sess.pc.connectionState = "connected";
      sess.pc.onconnectionstatechange();
    }
    const ringAfter = ringPending();
    check("接通后 45 秒计时器被撤掉（不会打到一半把自己掐断）", ringAfter === 0,
      ringAfter === 0 ? "" : `还剩 ${ringAfter} 个 45 秒计时器在跑`);
    const callStatus = window.document.querySelector("#call-status")?.textContent || "";
    check("通话状态显示「通话中」", callStatus.includes("通话中"), `实际「${callStatus}」`);

    /* 提示音 / 桌面通知的**函数本身**在 verify-prefs-features.js 里验得很细
       （开关 / 截断 / 授权分支 / 复用 AudioContext……），
       但**没人验过收到消息时 app 真的去调它们** —— appendIncoming 里那两行
       删掉，全量断言照样全绿。这里补的正是「事件到达 → 副作用发生」这最后一跳。 */
    console.log("\n11. 收到消息时真的响铃 / 弹通知");
    window.__probe.setPref("sound", true);
    window.__probe.setPref("notify", true);
    window.Notification.permission = "granted";

    /* 负例先行：正看着页面时不该弹通知（纯打扰），但提示音照响 */
    window.__hidden = false;
    window.__audio.started = 0;
    window.__notes.length = 0;
    await window.__probe.appendIncoming("bob", "第一条");
    const sounded = window.__audio.started;
    check("收到消息时真的响提示音", sounded === 1, `start() 调用了 ${sounded} 次`);
    const noNote = window.__notes.length;
    check("正看着页面时不弹通知（纯打扰）", noNote === 0, `弹了 ${noNote} 条`);

    window.__hidden = true;
    window.__notes.length = 0;
    await window.__probe.appendIncoming("bob", "第二条");
    const noted = window.__notes.length;
    check("切到后台后收到消息会弹通知", noted === 1, `弹了 ${noted} 条`);
    const note = window.__notes[0] || {};
    const noteOk = note.title === "鲍勃" && note.options?.body === "第二条";
    check("通知标题是好友名、正文是消息内容", noteOk, JSON.stringify(note));

    /* 负例：提示音开关关掉后，收到消息不该出声 */
    window.__probe.setPref("sound", false);
    window.__audio.started = 0;
    await window.__probe.appendIncoming("bob", "第三条");
    const muted = window.__audio.started;
    check("提示音关掉后收到消息不出声", muted === 0, `start() 仍调用了 ${muted} 次`);
    window.__probe.setPref("sound", true);
    window.__hidden = false;

    /* onStatus 是用户最早报的那个问题（「自己本端切换状态不能实时在对方更新」）
       的正主。它守着一条**没有断言**的不变量：隐身对别人呈现为「离线」，
       但 f.online 必须保持 true —— online 是「消息能不能实时送到」的事实依据，
       顺手置 false 会让前端误判去走离线队列。源码注释写得很清楚，但没人验。 */
    console.log("\n12. 对方切换状态");
    relay._emit("presence", "srv-bob", true, "online");
    const preOnline = headerText();
    check("前置：对方在线", preOnline.includes("在线"), `实际「${preOnline}」`);

    relay._emit("status", "srv-bob", "away");
    const awayOk = headerText().includes("离开");
    check("对方切成「离开」后会话头跟着变", awayOk, `实际「${headerText()}」`);

    relay._emit("status", "srv-bob", "invisible");
    const invOk = headerText().includes("离线");
    check("对方隐身后对这边呈现为「离线」", invOk, `实际「${headerText()}」`);

    /* 关键不变量：隐身只是**看起来**离线，连接其实还在 */
    const bob = window.__probe.friends().find((f) => f.id === "bob");
    const stillOnline = bob?.online === true;
    check("隐身时 f.online 仍是 true（置 false 会误判去走离线队列）",
      stillOnline, `online=${bob?.online}`);

    /* 负例：不认识的人改状态，不该动我这个好友 */
    relay._emit("status", "srv-ghost", "away");
    const ghostStill = headerText().includes("离线");
    check("无关人员的状态变化不会影响已知好友", ghostStill, ghostStill ? "" : "被不相干的人改掉了");

    console.log("\n13. 断线后好友全部置离线");
    relay._emit("presence", "srv-bob", true, "online");
    relay._emit("presence", "srv-carol", true, "online");
    const carolDot = () =>
      window.document.querySelector('#friend-list [data-friend="carol"] .avatar')?.className || "";
    const carolOn = /\bavatar-status\b/.test(carolDot());
    check("前置：另一个好友也在线", carolOn, `实际「${carolDot()}」`);

    relay._emit("close");
    const closedOk = headerText().includes("离线");
    check("断线后当前会话头显示「离线」", closedOk, `实际「${headerText()}」`);
    const carolOff = !/\bavatar-status\b/.test(carolDot());
    check("断线后**其他**好友的状态点也熄灭（不只当前会话）", carolOff, `实际「${carolDot()}」`);

    /* onMessage 是主路径：收到报文 → 解密 → 落库 → 界面。
       之前只测了尾巴上的 appendIncoming（直接调），中间「解密失败怎么降级、
       会话不存在会不会丢消息」这两条没人验 —— 而源码注释里特意警告过。 */
    console.log("\n14. 收到消息（解密 → 落库 → 界面）");
    const toastText = () => window.document.querySelector("#toast")?.textContent || "";
    /* 整个会话键都不存在 = 新设备 / 清过缓存后收到第一条消息的场景 */
    window.__probe.dropConversation("bob");
    window.__probe.render();

    /* 没有密钥、也没带 spk → decryptFrom 抛 no-key，走降级分支 */
    relay._emit("message", { from: "srv-bob", id: "srv-1", payload: { ct: "AAAA" } });
    await new Promise((r) => setTimeout(r, 150));
    const afterNoKey = listText();
    const archived = afterNoKey.includes("无法解密");
    check("会话不存在时照样建档（消息没被丢掉）", archived,
      archived ? "" : `实际「${afterNoKey.replace(/\s+/g, " ").trim().slice(0, 40)}」`);
    const readable = afterNoKey.includes("无法解密") && !afterNoKey.includes("[密文]");
    check("解密失败给的是能看懂的降级文案，不是「[密文]」", readable,
      readable ? "" : `实际「${afterNoKey.replace(/\s+/g, " ").trim().slice(0, 40)}」`);
    const toasted = toastText().includes("解密失败");
    check("首次解密失败会提示（并说明已自动重协商）", toasted, toasted ? "" : `实际「${toastText()}」`);

    /* 负例：连着失败不该每次都弹 —— 那就成了骚扰。
       先把 toast 改成哨兵值，若第二次又提示过，哨兵就会被覆盖。 */
    window.document.querySelector("#toast").textContent = "SENTINEL";
    relay._emit("message", { from: "srv-bob", id: "srv-2", payload: { ct: "AAAA" } });
    await new Promise((r) => setTimeout(r, 150));
    const once = toastText();
    const onlyOnce = once === "SENTINEL";
    check("连续解密失败只提示一次（不反复骚扰）", onlyOnce, onlyOnce ? "" : `实际「${once}」`);

    /* 正常路径：带上 spk 让 decryptFrom 能解出明文。
       密码学桩件的 decrypt 是「原样返回」，所以 ct 放明文的 base64 即可 ——
       这里验的是**链路通不通**，不是密码学对不对。 */
    const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
    relay._emit("message", {
      from: "srv-bob", id: "srv-3",
      /* spk 必须是**合法 base64**：解密前会先 b64decode 它，
         传个 "stub-spk" 这种非 base64 串会当场抛错，又走回降级分支
         （第一版就是这么写的，失败信息还指错了方向）。 */
      payload: { ct: b64("这条是解密出来的明文"), iv: b64("123456789012"), spk: b64("stub-public-key") },
    });
    await new Promise((r) => setTimeout(r, 250));
    const got = listText();
    const plain = got.includes("这条是解密出来的明文");
    check("能解密时显示真正的消息内容", plain,
      plain ? "" : `实际「${got.replace(/\s+/g, " ").trim().slice(-60)}」`);
  }

  console.log("\n15. 运行时错误");
  const realErrors = jsErrors.filter((e) => !/Not implemented|Could not parse CSS|Not implemented: HTMLFormElement/i.test(e));
  check("无脚本运行时错误", realErrors.length === 0, realErrors.slice(0, 2).join(" | ") || "无");

  console.log(`\n═══ 事件 → 界面 验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  window.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e);
  process.exit(1);
});

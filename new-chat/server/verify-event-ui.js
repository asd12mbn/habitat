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
         「接通后那个「无人接听」计时器还在不在」不必真等满时长：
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
        constructor() { this.connectionState = "new"; this.__transceivers = []; this.__sdpVideoRecvonly = false; }
        /* ⚠️ addTrack **不能**是空实现 —— 真实浏览器里它会建出一条
           transceiver（sender 挂上这条轨），而「视频通话中途切换摄像头」
           正是靠 `findNegotiatedVideoTransceiver(pc).sender.replaceTrack()`
           完成的。桩件空转的话，视频通话里压根找不到可用的 video 通道，
           切换会被 app 自己的兜底分支挡掉（「这条通话没有可用的视频通道」）——
           那看起来像产品缺陷，其实是桩件没模拟出真实能力。
           （这类「桩件比真实实现弱 → 功能测不到」与「桩件比真实实现聪明 →
           断言静默失效」是同一个坑的两面，都要主动避开。） */
        addTrack(track) {
          const kind = track?.kind || "audio";
          const t = {
            kind, mid: null, direction: "sendrecv",
            /* ⚠️ 这个标记很重要，见 setLocalDescription 里的说明 ——
               只有 addTrack 建出来的才会在协商时拿到 mid。 */
            __fromAddTrack: true,
            sender: { track, replaceTrack: async (next) => { t.sender.track = next; } },
            receiver: { track: { kind, readyState: "live", muted: false } },
          };
          this.__transceivers.push(t);
          return t;
        }
        /* 语音通话里**主叫**的 createPC 会预占一路 video transceiver，
           而「中途开摄像头」正是靠它 replaceTrack 完成的。
           桩件必须真的建出这个对象、并实现 getTransceivers ——
           缺了它那条路径会 TypeError 直接崩（实测崩过一次），
           等于这条路从来没被测到。 */
        addTransceiver(kind, init) {
          const t = {
            kind,
            /* ⚠️ mid 必须显式初始化为 null，**不能省略这个字段**。
               真实浏览器里 addTransceiver 出来的 transceiver 在协商前
               mid 就是 null —— 这正是「孤儿 transceiver」的判据，
               也是 findNegotiatedVideoTransceiver 绕开它的依据。
               桩件若不写这个字段，`t.mid !== null` 恒为 true，
               那条查找逻辑就永远测不出问题。 */
            mid: null,
            direction: (init && init.direction) || "sendrecv",
            sender: { track: null, replaceTrack: async (track) => { t.sender.track = track; } },
            /* ⚠️ 预占出来的 transceiver **也带一条 video receiver.track** ——
               这不是多余，而是那个陷阱的真实成因：
               真实浏览器里 addTransceiver 会同时建出 sender 与 receiver，
               所以 `find(t => t.receiver?.track?.kind === "video")`
               **会命中这条 mid:null 的孤儿**（它排在前面），
               replaceTrack 换上去静默无效。
               桩件若把 receiver.track 置成 null，那条 naive 查找就命中不到孤儿，
               这个 bug 在回归里就永远不复现。 */
            receiver: { track: { kind, readyState: "live", muted: true } },
          };
          this.__transceivers.push(t);
          return t;
        }
        getTransceivers() { return this.__transceivers.slice(); }
        async createOffer() { return { sdp: "stub-sdp" }; }
        /* 记录「生成 answer 那一刻，视频 m-line 的方向是什么」。
           这是断言的关键判据：被叫必须在 createAnswer **之前**把方向
           从 recvonly 改回 sendrecv（answer 之后就晚了，不会重新协商）。
           方向降级本身在 setRemoteDescription 里做（更贴近浏览器真实时序）。 */
        async createAnswer() {
          const vtx = this.__transceivers.find((t) => t.mid !== null && t.receiver?.track?.kind === "video");
          this.__answerVideoDirection = vtx ? vtx.direction : null;
          return { sdp: "stub-sdp" };
        }
        async setLocalDescription() {
          /* ⚠️ 真实浏览器里 setLocalDescription **会给参与协商的 transceiver 分配 mid**
             （mid 从 null 变成 "0"/"1"…），这一步就是「协商完成」的分界。
             本项目所有「找一条能用的通道」的逻辑都以 `mid !== null` 为判据 ——
             `findNegotiatedVideoTransceiver` 靠它绕开**孤儿 transceiver**。
             桩件若不在这里分配 mid，主叫侧**永远**找不到已协商通道，
             「视频通话里切换摄像头」会被兜底分支挡掉 ——
             看起来像产品缺陷，其实是桩件没模拟出协商这一步。

             ⚠️⚠️ 但**只能给 addTrack 建出来的那些**分配 mid。
             一开始图省事写成「遍历全部、mid 是 null 就补一个」，
             结果是**把孤儿 transceiver 也一起转正了** ——
             而「孤儿」正是这个项目里两个既有缺陷（D70 被叫预占 /
             D71 换到孤儿上）赖以成立的前提。那两条注入当场变成
             「没抓到」，理由还看不出来（它们是既有注入，不在我改的范围内）。
             **桩件的作用面要比被测逻辑更保守**：它只该补上真实浏览器
             确定会做的事，不能顺手「修好」被测代码的坑。 */
          this.__transceivers.forEach((t, i) => {
            if (t.__fromAddTrack && (t.mid === null || t.mid === undefined)) t.mid = String(i);
          });
        }
        /* setRemoteDescription 必须**真的按 offer 建出 transceiver 并分配 mid** ——
           被叫那条可用的 video transceiver 就是这一步产生的（不是预占来的）。
           桩件若只记 desc 不建对象，被叫侧就只剩一条 mid:null 的孤儿，
           findNegotiatedVideoTransceiver 必然返回 null，
           整条「被叫中途开摄像头」的链路在测试里根本走不通。 */
        async setRemoteDescription(desc) {
          this.remoteDescription = desc || { type: "answer" };
          if (desc?.type === "offer") {
            /* 按 offer 的 m-line 建：先 video 再 audio（主叫预占 video 在前），
               每条都分到非空 mid，模拟真实协商的结果。
               方向先置 recvonly —— 这正是浏览器对「手上还没有 video track
               的被叫」的默认降级，也是「手机开摄像头对方看不到」的根因。 */
            const vt = {
              kind: "video", mid: String(this.__transceivers.length),
              direction: "recvonly",   /* ← 浏览器对被叫的默认降级 */
              sender: { track: null, replaceTrack: async (track) => { vt.sender.track = track; } },
              receiver: { track: { kind: "video", readyState: "live", muted: true } },
            };
            this.__transceivers.push(vt);
            const at = {
              kind: "audio", mid: String(this.__transceivers.length),
              direction: "sendrecv",
              sender: { track: null, replaceTrack: async (track) => { at.sender.track = track; } },
              receiver: { track: { kind: "audio", readyState: "live", muted: false } },
            };
            this.__transceivers.push(at);
          }
        }
        /* 记下每一条真正被加进去的候选 —— 「候选有没有补上」这件事
           唯一可靠的判据就是 addIceCandidate 被调用过。
           不能改看 pendingCandidates 还剩什么：补加成功后会立刻清空，
           「数组空了」既可能是补加成功，也可能是压根没搬过来。 */
        async addIceCandidate(candidate) { (window.__iceAdded ||= []).push(candidate); }
        close() { this.connectionState = "closed"; }
        addEventListener() {} removeEventListener() {}
      };
      /* ── MediaStream 桩件 ──
         jsdom 没有 MediaStream，而 `pc.ontrack` 的修复完全依赖它的语义：
         「轨是**并进**一个自己的容器，不是整体覆盖」。
         少了这个桩件，那条断言就无处落脚 —— 而它正是「对方开了摄像头
         却看不到画面」的直接成因（实测：video 先到、audio 后到并用
         streams[0] 覆盖，video 被从 srcObject 里抹掉）。 */
      window.MediaStream = class {
        constructor(tracks = []) { this.__tracks = tracks.slice(); }
        getTracks() { return this.__tracks.slice(); }
        getAudioTracks() { return this.__tracks.filter((t) => t.kind === "audio"); }
        getVideoTracks() { return this.__tracks.filter((t) => t.kind === "video"); }
        /* ⚠️ 这里**刻意不做去重** —— 真实浏览器的 MediaStream.addTrack
           对同一条轨重复调用就是会挂两遍（它没有义务帮你判重）。
           桩件若自带去重，app 层漏掉 track.id 判断也测不出来：
           实测 D73（去掉去重判断）就是这么变成「断言形同虚设」的。
           **桩件比真实实现聪明 = 断言静默失效**，这类坑要主动避开。 */
        addTrack(track) { this.__tracks.push(track); }
        removeTrack(track) { this.__tracks = this.__tracks.filter((t) => t.id !== track.id); }
      };
      /* <video>.srcObject 在 jsdom 里也是个普通属性，但 ontrack 的判据
         要靠它——显式声明成可读写，避免赋值被静默吞掉。 */
      try {
        const proto = window.HTMLMediaElement?.prototype;
        if (proto && !("srcObject" in proto)) {
          Object.defineProperty(proto, "srcObject", {
            configurable: true, writable: true, value: null,
          });
        }
      } catch { /* 老 jsdom 忽略 */ }
      if (!window.navigator.mediaDevices) {
        Object.defineProperty(window.navigator, "mediaDevices", {
          /* 桩件要给出 getAudioTracks / getVideoTracks / addTrack ——
             app 的通话按钮状态（syncCallButtons）与「语音中途开摄像头」
             都要读它们。少了任何一个，一次 TypeError 就把整段断言吞掉：
             实测第 10 节起 20 多条断言**一条都没跑**，回归网直接破了个大洞。 */
          value: {
            getUserMedia: async (constraints = {}) => {
              (window.__gmCalls ||= []).push({
                video: !!constraints.video,
                /* 记下请求的**朝向** —— 前后摄像头切换靠的就是这个字段。
                   不记下来的话，「切后置」与「切前置」在断言里长得一模一样，
                   只能验出「有没有重新取流」，验不出「取的是不是想要那颗」。 */
                facing: constraints.video && typeof constraints.video === "object"
                  ? (constraints.video.facingMode?.ideal || constraints.video.facingMode || null)
                  : null,
                /* ⚠️ 音频与视频的 deviceId 都要记。
                   只记 video 的话，「重连麦克风时不许带 deviceId」这条
                   永远测不出问题：`withPreferredDevices({audio:true})`
                   把 deviceId 塞在 **audio** 里，而桩件根本没看 audio ——
                   缺陷版与正确版记下来一模一样（都是 null），
                   断言恒为真，缺陷注进去也不会有任何红行。
                   （PITFALLS F：桩件的作用面必须能照出被测的错误。） */
                deviceId: (constraints.video && typeof constraints.video === "object"
                  ? (constraints.video.deviceId?.ideal || constraints.video.deviceId || null)
                  : null) || (constraints.audio && typeof constraints.audio === "object"
                    ? (constraints.audio.deviceId?.ideal || constraints.audio.deviceId || null)
                    : null),
              });
              /* 记下每一路返回的流，并让 track.stop() 可被观测 ——
                 预取最严重的失败是**流泄漏**（没接电话却一直开着麦克风），
                 要断言它就必须能数出「还有几路流活着」。 */
              const state = { video: !!constraints.video, stopped: false };
              (window.__streams ||= []).push(state);
              const mkTrack = (kind) => ({
                kind, enabled: true, readyState: "live", onended: null,
                /* ⚠️ `muted` / `onmute` / `onunmute` 必须有 —— 真实 MediaStreamTrack
                   上它们都存在，而「麦克风被系统暂时占走」走的正是 muted 这条路
                   （Safari/iOS 系统来电就是这样，轨的 readyState 仍是 live）。
                   桩件不给这两个字段的话：`watchLocalTrackEnded` 里那句
                   `track.onmute = ...` 只是给对象加了个没人调的属性，
                   测试**永远模拟不出**「暂时被占」这个更常见的场景。
                   muted 默认 false：真实轨刚开始就是能用的。 */
                muted: false, onmute: null, onunmute: null,
                /* ⚠️ id 必须有，且每次取流都要**不同** —— 前后摄像头切换的判据
                   就是「transceiver 上的轨身份变了」。若桩件的 id 恒定，
                   那条断言永远为假（或永远为真），等于没验。 */
                id: kind + "-" + (window.__trackSeq = (window.__trackSeq || 0) + 1),
                /* ⚠️ getSettings 必须有，而且必须真的报出 deviceId。
                   真实轨上它存在，而「记住上次用的设备、下次优先用它」
                   （rememberMediaDevices / callStreamConstraints）全靠它 ——
                   桩件不实现的话，app 那边读到的 deviceId 恒为 undefined，
                   于是**永远存不下**记忆设备，紧接着
                   「重连麦克风不能带 deviceId」这条断言就失去了对立面：
                   带不带 deviceId 行为完全一样，缺陷注进去也不会有任何断言变红。
                   （这正是「桩件比真实实现弱 → 被测的错就永远测不出来」，
                   与「桩件比真实实现聪明 → 断言静默失效」是同一个坑的两面。） */
                getSettings: () => ({ deviceId: "dev-" + kind }),
                stop() { state.stopped = true; this.readyState = "ended"; },
              });
              /* ⚠️ 按请求造轨道，别无条件给 audio ——
                 「通话中途开摄像头」请求的是 `{video:true}`（**没有** audio），
                 桩件若也造一条 audio，那一路就不符合真实行为，
                 断言会基于错误的媒体组成下结论。 */
              const tracks = [];
              if (constraints.audio) tracks.push(mkTrack("audio"));
              if (constraints.video) tracks.push(mkTrack("video"));
              const stream = {
                getTracks: () => tracks,
                getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
                getVideoTracks: () => tracks.filter((t) => t.kind === "video"),
                addTrack: (track) => tracks.push(track),
                /* ⚠️ 真实 MediaStream **有** removeTrack（前后切换要靠它把旧轨
                   摘下来）。桩件少了它，switchCamera 里那句 removeTrack 会落进
                   它自己的 try/catch 被静默吞掉 —— 于是「旧轨还在 localStream 里」
                   这个真缺陷在测试里永远暴露不出来。
                   判据必须贴合真实能力，缺了就等于给被测代码开了后门。 */
                removeTrack: (track) => {
                  const i = tracks.indexOf(track);
                  if (i >= 0) tracks.splice(i, 1);
                },
              };
              /* 需要模拟「设备唤醒很慢」时，把这一路挂起，由用例决定何时放行 ——
                 预取的并发泄漏只在「上一次还没返回」时才暴露，必须能控时序。 */
              if (window.__gmGate) {
                return new Promise((resolve) => { window.__gmGate.queue.push(() => resolve(stream)); });
              }
              return stream;
            },
            /* ── enumerateDevices 桩件 ──
               「切换」按钮的显隐取决于**设备上到底有几颗摄像头**，
               而那个数字只能从 enumerateDevices 得到。
               不桩的话 countVideoInputs() 走 catch 恒返回 0 →
               按钮永远 hidden → 切换功能在测试里等于不存在。
               默认给两颗（前置 + 后置），用例可临时改成一颗来验「按钮不出现」。 */
            enumerateDevices: async () => {
              const n = window.__camCount ?? 2;
              const out = [];
              for (let i = 0; i < n; i += 1) {
                out.push({ kind: "videoinput", deviceId: "cam-" + i, label: i === 0 ? "前置" : "后置" });
              }
              out.push({ kind: "audioinput", deviceId: "mic-0", label: "麦克风" });
              return out;
            },
          },
          configurable: true, writable: true,
        });
      }

      /* ── Permissions API 桩件 ──
         app 现在用 `navigator.permissions.query({name})` 判断「媒体是否已授权」，
         **已授权才自动预取**（未授权就预取会在响铃期间弹权限框，时机不对）。
         jsdom 没有这个 API，不补的话 app 会走到 catch 退化成 unknown →
         预取永远不启动 → 新加的预取断言全部假红（看着像产品坏了，其实是桩件缺）。
         默认给 granted（等于「用户之前允许过」），个别用例再临时改成 prompt。 */
      window.__permState = "granted";
      /* 模拟 Safari / Firefox / 微信内置浏览器：按 name 查媒体权限**直接抛错**。
         这不是假想 —— WKWebView 内核就是这么做的，不兜底的话预取永不启动。 */
      window.__permThrows = false;
      if (!window.navigator.permissions) {
        Object.defineProperty(window.navigator, "permissions", {
          value: {
            query: async (desc = {}) => {
              if (window.__permThrows) throw new TypeError("permissions.query is not supported");
              return { state: window.__permState, name: desc.name };
            },
          },
          configurable: true, writable: true,
        });
      }

      /* ── media 元素的 play() 桩件 ──
         jsdom 的 HTMLMediaElement.play() 是「not implemented」桩，它**返回 undefined**，
         于是 app.js 里 `el.play?.().catch(...)` 会在 `.catch` 处抛
         TypeError: Cannot read properties of undefined —— 一次崩溃就把后面
         **所有**断言吞掉（实测第 10 节「通话接通后不会自己挂断」起整段没跑，
         20 多个断言等于没验）。真实浏览器里 play() 必定返回 Promise，
         所以这是测试环境的缺口，不是产品 bug：补一个真返回 Promise 的桩。 */
      window.HTMLMediaElement.prototype.play = () => Promise.resolve();
      window.HTMLMediaElement.prototype.pause = () => {};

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

      /* jsdom 没有 URL.createObjectURL，而收文件最后一步要靠它生成本地预览地址。
         不桩掉的话整条链路会在「分片已到齐、消息已入库」之后才抛错，
         表现为「文件收不到」—— 一个由测试环境伪装出来的产品 bug。 */
      if (!window.URL.createObjectURL) {
        window.URL.createObjectURL = () => "blob:stub";
        window.URL.revokeObjectURL = () => {};
      }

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
    /* 主叫侧的「拿到流但还没托管给 callSession」那一份。
       双击呼叫按钮时它会被第二路覆盖 —— 这是主叫侧唯一的泄漏点。 */
    pendingStream: () => pendingLocalStream,
    /* 通话中开关摄像头 —— 它有一条「现取摄像头」的路径，
       而那一份流是局部变量，处理不好就成了漏掉的设备。 */
    camToggle: () => $("#call-camera-btn").click(),
    /* 来电记录也要能看 —— 被叫侧「响铃期间攒下的候选」就挂在它上面，
       而那正是最容易漏的一环（候选全攒着、接听后却没人搬走）。 */
    offer: () => incomingOffer,
    /* 接听 —— 被叫侧「候选搬移」那一步就在这个函数里，不真调它验不到。 */
    accept: () => acceptIncomingCall(),
    endCall: () => endCall(false),
    /* 预取流的可观测面（来电提速那一条链路）。
       「有没有泄漏」只能靠这两个探针判：
         · prefetch 有值 = 有一路设备正被拿着（麦克风指示灯是亮的）
         · 拒接/取消/超时之后它必须变回 null，否则就是「没接电话却一直开麦」。
       直接读全局变量最可靠 —— 流的 stop 是幂等的，事后补调也看不出来。 */
    prefetch: () => ({ stream: prefetchedStream, key: prefetchedFor, pending: !!prefetchPending }),
    /* 预取的判据必须落在「真实调用」上 —— 开设备的次数与授权状态，
       而不是内部变量。上面那行是给「有没有拿到流」用的。 */
    gmCalls: () => (window.__gmCalls || []).slice(),
    gmCount: () => (window.__gmCalls || []).length,
    setPerm: (state) => { window.__permState = state; },
    setPermThrows: (v) => { window.__permThrows = !!v; },
    /* ── 预取并发泄漏的观测台 ──
       「流泄漏」是预取最严重的失败，但它只在**上一次预取还没返回**时才出现，
       默认桩件（立即 resolve）永远碰不到那个时序，等于没测。
       这里开一个闸门：所有 getUserMedia 挂起，由用例决定放行顺序。 */
    openGate: () => { window.__gmGate = { queue: [] }; },
    closeGate: () => { const g = window.__gmGate; window.__gmGate = null; return g ? g.queue.length : 0; },
    gateSize: () => (window.__gmGate ? window.__gmGate.queue.length : 0),
    /* 放行第 n 个（0 起）挂起的取流请求 */
    releaseGate: (n = 0) => {
      const g = window.__gmGate;
      if (!g || !g.queue[n]) return false;
      const fn = g.queue.splice(n, 1)[0];
      fn();
      return true;
    },
    /* 还活着（没被 stop）的流 —— 判「有没有泄漏」的唯一可靠依据 */
    liveStreams: () => (window.__streams || []).filter((s) => !s.stopped).length,
    totalStreams: () => (window.__streams || []).length,
    /* 点真实的摄像头按钮，走**线上那条** click 处理器 ——
       不另写一份「等价逻辑」，否则测的就不是线上代码了。 */
    toggleCamera: () => document.getElementById("call-camera-btn")?.click(),
    /* ── 视频 transceiver 的观测台 ──
       「中途开摄像头对方收不到」的根因是**方向**（answer 把视频 m-line
       降级成 recvonly 后锁死），不是轨道的多少。要断言它就必须能看到协商结果。 */
    callPc: () => callSession?.pc || null,
    transceivers: () => (callSession?.pc?.getTransceivers?.() || []).map((t) => ({
      mid: t.mid, direction: t.direction,
      recvKind: t.receiver?.track?.kind ?? null,
      senderHasTrack: !!t.sender?.track,
    })),
    /* answer 生成那一刻视频 m-line 的方向 —— 判「有没有赶在 createAnswer 之前改」 */
    answerVideoDirection: () => callSession?.pc?.__answerVideoDirection ?? null,
    /* ── ontrack 的观测台 ──
       模拟「对端来了一条轨」，并返回处理完之后远端元素的 srcObject 里有什么。
       options.withStream 控制 event.streams 的内容 —— 这正是这个 bug 的核心变量：
         · 对端用 replaceTrack 换上的轨 → streams 为空
         · 对端用 addTrack 挂上的轨   → streams 带一个流
       音视频分两路到、携带的 stream 信息不对称，旧写法会把先到的抹掉。 */
    trackEvent: (kind, options = {}) => {
      const pc = callSession?.pc;
      if (!pc?.ontrack) return null;
      const el = document.getElementById("call-remote-video");
      /* 造一条轨（id 要稳定，才能验「重复触发幂等」）。
         ⚠️ 这里**不能用模板字符串** —— 整段探针是被一个模板字符串
         包裹后注入到 app.js 里的（见下面的 PROBE），
         在模板字符串内部再写反引号会直接把它截断、整个文件语法错。
         这个坑踩过一次：改了探针后 node --check 报
         "Unexpected identifier"，行号指向毫不相干的地方。 */
      const track = {
        kind, id: options.id || ("stub-" + kind + "-" + Math.random().toString(36).slice(2, 7)),
        enabled: true, stop() {},
      };
      let streams = [];
      if (options.withStream) {
        /* 模拟「对端 addTrack 挂上来的流」：流里就是这条轨 */
        const s = new window.MediaStream([track]);
        streams = [s];
      }
      pc.ontrack({ track, streams });
      return (el?.srcObject?.getTracks?.() || []).map((t) => t.kind);
    },
    /* ── 模拟「本地摄像头轨被系统切断」──
       手机来电抢占、别的应用抢相机、USB 摄像头拔出、用户在系统设置里
       撤销权限 —— 这些都会让轨静默变成 ended（不抛异常、不报错），
       本地小窗随即变成黑屏或卡住最后一帧。
       这个探针就是把那条轨推到 ended 并触发 onended，
       完全复刻浏览器在设备被夺走时的行为。
       ⚠️ 注释里也不能有反引号（整段探针是被模板字符串包裹注入的）。 */
    killLocalVideoTrack: () => {
      const tracks = callSession?.localStream?.getVideoTracks?.() || [];
      let n = 0;
      for (const t of tracks) {
        try { t.readyState = "ended"; } catch (e) { /* 只读时忽略 */ }
        try { if (typeof t.onended === "function") t.onended({ type: "ended", target: t }); }
        catch (e) { /* 处理器自身抛错不该影响用例 */ }
        n += 1;
      }
      return n;
    },
    /* 本地流里 video 轨的存活情况 —— 判「按钮还认不认这条轨」 */
    localVideoState: () => {
      const tracks = callSession?.localStream?.getVideoTracks?.() || [];
      return {
        count: tracks.length,
        ended: tracks.filter((t) => t.readyState === "ended").length,
        enabled: tracks.filter((t) => t.enabled !== false).length,
        camOn: !!callSession?.camOn,
      };
    },
    /* 远端两路媒体元素当前的轨。
       ⚠️ 2026-09-21 起音频**不再挂在 video 元素上**，而是分流到独立的
       #call-remote-audio 元素（#1「语音通话接通了却没声音」的根因修复）。
       所以这里必须把两个元素一起返回，只查 video 元素会把音频一律数成 0。
       返回的是「元素 → 轨 kind 列表」的映射，断言按需取用。
       ⚠️ 注释里不能出现反引号 —— 整段探针是被模板字符串包裹注入的。 */
    remoteTracks: () => {
      const pick = (id) => {
        const el = document.getElementById(id);
        return (el?.srcObject?.getTracks?.() || []).map((t) => t.kind);
      };
      return { video: pick("call-remote-video"), audio: pick("call-remote-audio") };
    },
    /* 远端画面元素上挂的轨（只该有视频轨）—— 画面相关的断言用这个 */
    remoteVideoTracks: () => {
      const el = document.getElementById("call-remote-video");
      return (el?.srcObject?.getTracks?.() || []).map((t) => t.kind);
    },
    /* 远端音频元素上挂的轨（只该有音频轨）*/
    remoteAudioTracks: () => {
      const el = document.getElementById("call-remote-audio");
      return (el?.srcObject?.getTracks?.() || []).map((t) => t.kind);
    },
    /* ── 通话浮层上「盖在远端画面之上的那层」是否可见 ──
       .call-center（头像 + 名字）是绝对定位叠在视频之上的，DOM 里排在
       #call-remote-video 后面 → 后出现的在上层。
       纯语音通话时它该显示（没画面可看，头像就是内容）；
       但**一旦远端有画面，它就会挡住对方的脸**（默认 top:16vh，
       手机横屏还被挪到 top:16px 也一样挡）。
       这个「有没有真的隐藏」只能看类名，没有别的可靠判据。
       ⚠️ 注释里也不能出现反引号 —— 整段探针是被模板字符串包裹注入的。 */
    overlayPieces: () => {
      const center = document.querySelector("#call-overlay .call-center");
      const avatar = document.getElementById("call-audio-avatar");
      if (!center) return { centerExists: false, faceLayerGone: false };
      const visuallyHidden = (el) => !el || el.classList.contains("hidden")
        || el.hidden === true || el.getAttribute("aria-hidden") === "true";
      /* 「有没有东西压在画面上」的判据 = **整层容器**不可见。
         容器是 .call-center（含头像 / 名字 / 状态），它一 hidden 就整层不显示。
         ⚠️ 不要逐个查子节点 —— 父级藏了、子节点类名还在是正常且无害的，
         逐个查会把已经正确的实现误判成失败（第一版就是这么错的）。
         也**不能**把「元素不存在」当成已隐藏（节点被误删也会通过），
         所以 centerExists 单独报出来给断言判。 */
      return {
        centerExists: true,
        centerHidden: visuallyHidden(center),
        faceLayerGone: visuallyHidden(center),
        /* 留一个诊断面：容器可见但头像单独藏着，说明是「只藏了头像」那种半吊子状态 */
        avatarHidden: visuallyHidden(avatar),
      };
    },
    decline: () => declineIncomingCall(),
    appendIncoming: (key, text) => appendIncoming(key, text),
    setPref: (k, v) => setPref(k, v),
    friends: () => friends,
    /* ── 前后摄像头切换的观测台 ──
       切换有**三个**可观测面，缺一个就会漏掉一整类失效：
         · 有没有重新取流、取的是哪个朝向（gmCalls 里最后一条）
         · 新的轨有没有真的换到**已协商**的 transceiver 上
           （replaceTrack 被调用过 = 对端真的能收到新画面）
         · 旧轨有没有被释放、localStream 里是不是只剩新轨
           （不释放 = 摄像头指示灯长亮 + 移动端两摄像头互斥）
       ⚠️ 注释里不能出现反引号 —— 整段探针是被模板字符串包裹注入的。 */
    /* 切换按钮当前是否可见（hidden 属性）。
       它的显隐本身就是一条契约：只有一颗摄像头时不该出现 ——
       点了毫无反应比没这个按钮更让人困惑。 */
    switchBtnHidden: () => {
      const b = document.getElementById("call-switch-cam-btn");
      return b ? b.hidden === true : null;
    },
    /* 当前会话记录的朝向偏好 + 本机存的偏好（两个面都要看：
       会话上的决定本次通话，localStorage 的决定下次开摄像头） */
    camFacing: () => ({
      session: callSession?.camFacing ?? null,
      stored: (() => { try { return localStorage.getItem(CAM_FACING_KEY); } catch (e) { return null; } })(),
      multiCam: callSession?.multiCam ?? null,
    }),
    /* 真的去点那个按钮 —— 走线上那条 click 处理器，不另写等价逻辑 */
    clickSwitchCam: () => {
      const b = document.getElementById("call-switch-cam-btn");
      if (!b) return false;
      b.click();
      return true;
    },
    /* 已协商视频 transceiver 上 sender 现在挂的轨 ——
       「换上了没有」的唯一直接判据。返回值里带 mid，
       这样断言能同时证明「命中的是已协商那条，不是 mid:null 的孤儿」。 */
    negotiatedVideoSender: () => {
      const pc = callSession?.pc;
      const list = pc?.getTransceivers?.() || [];
      const t = list.find((x) => x.mid !== null && (x.kind === "video" || x.receiver?.track?.kind === "video"));
      if (!t) return null;
      return { mid: t.mid, hasTrack: !!t.sender?.track, trackId: t.sender?.track?.id || null };
    },
    /* 存活轨数（含 video）—— 判「旧轨有没有被停掉」用。
       直接数 window.__streams 里 stopped=false 的，是**全局**视角：
       旧设备没停的话这里会多出一路，跑几次就累积成「摄像头灯一直亮」。 */
    /* ── 麦克风被夺走 / 重连 的观测台 ──
       同样有三个可观测面：
         · 界面有没有**明说**（静音按钮的文案 + 常驻提示条）
         · 对端知不知道（已协商 audio transceiver 上的 sender 轨被置空/换新）
         · 重连时有没有真的重新取麦、且**不**误碰 video 轨 */
    /* 通话中那条常驻提示条的状态 —— 它是「用户会不会知道」的唯一凭证。
       ⚠️ 不能用 toast 来判：toast 2.6 秒自动消失，断言跑的时候早没了；
       而这件事恰恰要求「留到用户处理为止」，所以必须验常驻层。 */
    callNotice: () => {
      const box = document.getElementById("call-notice");
      const action = document.getElementById("call-notice-action");
      if (!box) return null;
      return {
        visible: box.hidden === false,
        text: document.getElementById("call-notice-text")?.textContent || "",
        actionLabel: action && action.hidden === false ? action.textContent : null,
      };
    },
    /* 点提示条上的动作按钮（走线上那个 onclick，不另写等价逻辑） */
    clickCallNoticeAction: () => {
      const action = document.getElementById("call-notice-action");
      if (!action || action.hidden) return false;
      action.click();
      return true;
    },
    /* 静音按钮此刻显示成什么 —— 「麦克风坏了」必须让用户看得见。
       显示正常但点了没用是用户最难排查的一类故障（他会反复点）。 */
    muteButton: () => {
      const b = document.getElementById("call-mute-btn");
      if (!b) return null;
      return {
        label: b.lastElementChild?.textContent || "",
        ariaPressed: b.getAttribute("aria-pressed"),
        unusable: b.classList.contains("is-unusable"),
      };
    },
    /* 把本地某条音频轨弄成「被系统夺走」—— 这是**唯一**能触发那条路径的方式。
       ended 与 muted 两种都要能造：前者是设备被拔掉，后者是暂时被占
       （Safari/iOS 系统来电走这条，且 readyState 仍报 live）。 */
    killLocalAudioTrack: (mode = "ended") => {
      const list = callSession?.localStream?.getAudioTracks?.() || [];
      if (!list.length) return false;
      list.forEach((t) => {
        if (mode === "muted") {
          /* 真实的顺序是先 muted 再触发 onmute —— 反过来会被
             isUsableAudioTrack 判成「还能用」，事件处理里就不会提示。 */
          t.muted = true;
          if (typeof t.onmute === "function") t.onmute();
        } else {
          t.readyState = "ended";
          if (typeof t.onended === "function") t.onended();
        }
      });
      return true;
    },
    /* 让那条音频轨「自己恢复」—— 模拟系统来电结束后设备回来 */
    reviveLocalAudioTrack: () => {
      const list = callSession?.localStream?.getAudioTracks?.() || [];
      if (!list.length) return false;
      list.forEach((t) => {
        t.muted = false;
        if (typeof t.onunmute === "function") t.onunmute();
      });
      return true;
    },
    /* 本机音频轨的现状（给「有没有被 replaceTrack(null) 通知对端」做前置校验） */
    localAudio: () => {
      const list = callSession?.localStream?.getAudioTracks?.() || [];
      return list.map((t) => ({ id: t.id, readyState: t.readyState, muted: t.muted, enabled: t.enabled }));
    },
    /* 已协商 audio transceiver 上 sender 现在挂的轨 ——
       null 表示「已经告诉对端别再等这一路」（replaceTrack(null) 的效果）。
       ⚠️ 也要报 trackKind：只查「有没有轨 / 轨身份变没变」验不出
       「把麦克风换到了 video 通道上」这种错 —— 那种情况下轨身份同样变了，
       只有比对 kind 才看得出来。 */
    negotiatedAudioSender: () => {
      const pc = callSession?.pc;
      const list = pc?.getTransceivers?.() || [];
      const t = list.find((x) => x.mid !== null && (x.kind === "audio" || x.receiver?.track?.kind === "audio"));
      if (!t) return null;
      return {
        mid: t.mid,
        hasTrack: !!t.sender?.track,
        trackId: t.sender?.track?.id || null,
        trackKind: t.sender?.track?.kind || null,
      };
    },
    /* 本机某条轨身上挂了 onended / onmute 没有 —— 重连出来的**新**轨
       必须也挂上，否则它再被夺走时整条提示链就断了（用户第二次就没提示）。 */
    trackWatchers: (id) => {
      const all = [
        ...(callSession?.localStream?.getAudioTracks?.() || []),
        ...(callSession?.localStream?.getVideoTracks?.() || []),
      ];
      const t = all.find((x) => x.id === id);
      if (!t) return null;
      return { onended: typeof t.onended === "function", onmute: typeof t.onmute === "function" };
    },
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
       ⚠️ 「已送达」的依据是**对端的端到端回执**，不是服务端 ack ——
       服务端判定投递只看目标 socket 的 readyState，手机切网络 / 进后台时
       TCP 会静默死亡（没有 FIN），服务端要等心跳超时才发现，这期间消息
       全写进死 socket 却照样回 delivered。「服务端说送达」和「对方真收到」
       是两件事，所以 ack 只能证明「消息离开了本机」。
       （这条断言以前发的是 ack，属于旧设计的残留 —— ack 改成调试痕迹之后
        它就一直假红，还顺带把「已送达」整节拖下水。） */
    console.log("\n6. 消息状态链：已发送 → 已送达 → 已读");
    const listText = () => window.document.querySelector("#message-list")?.textContent || "";
    window.__probe.setConversation("bob", [
      { id: "m1", from: "me", text: "你好", time: "10:00", status: "已发送" },
    ]);
    window.__probe.render();
    check("基线：刚发出去是「已发送」", listText().includes("已发送"),
      listText().includes("已发送") ? "" : `实际「${listText().slice(0, 40)}」`);
    /* 负例：服务端 ack（哪怕写着 delivered）**不能**推进状态 */
    relay._emit("ack", { status: "delivered", id: "m1" });
    check("服务端 ack 不会把状态推进成「已送达」（它只证明离开了本机）",
      listText().includes("已发送") && !listText().includes("已送达"),
      listText().includes("已发送") && !listText().includes("已送达") ? "" : `实际「${listText().slice(0, 40)}」`);
    /* 对端的端到端回执才是「已送达」的唯一依据（from 是 serverId） */
    relay._emit("delivered", { from: "srv-bob", payload: { ids: ["m1"] } });
    check("对端端到端回执让状态变成「已送达」", listText().includes("已送达"),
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
       「无人接听」计时器真的没了（比如分支没走到、或 ringTimer 被提前改过）。
       这里在 jsdom 里真建一次通话、真触发一次 connected，然后查计时器台账。 */
    console.log("\n10. 通话接通后不会自己挂断");
    await window.__probe.startCall(false);
    const sess = window.__probe.session();
    check("拨号后建起通话会话", !!sess,
      sess ? "" : "callSession 仍为 null（WebRTC 桩件没撑住？）");
    /* 呼叫超时的值从源码里取，不写死 —— 写死 45000 会在超时改成 60 秒后
       变成假红（实测就是这么红的：断言写在 45 秒时代，值改成 60 秒后没人记得同步）。 */
    const ringMs = Number((appRaw.match(/const CALL_RING_TIMEOUT_MS = (\d+)/) || [])[1] || 0);
    const ringPending = () => [...window.__timers.values()].filter((d) => d === ringMs).length;
    const ringBefore = ringPending();
    check(`呼叫阶段挂着「无人接听」计时器（${ringMs}ms）`, ringBefore > 0,
      ringBefore > 0 ? "" : `没有 ${ringMs}ms 计时器 —— 后面那条断言就成了空转`);
    if (sess?.pc) {
      sess.pc.connectionState = "connected";
      sess.pc.onconnectionstatechange();
    }
    const ringAfter = ringPending();
    check(`接通后「无人接听」计时器被撤掉（不会打到一半把自己掐断）`, ringAfter === 0,
      ringAfter === 0 ? "" : `还剩 ${ringAfter} 个计时器在跑`);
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

    /* 头像：一个值两种语义。
       用户报的四个症状里有两个能在运行时直接验：
         · 对方换头像后这边**不刷新页面**就该跟着变（onProfileUpdate）
         · 头像若不是「首字」而是几万字符的 data URL，**绝不能**铺成一段文本
           （那就是用户说的「很长的乱码」）
       桩件里的好友头像本来只有 1 个字（"鲍"），所以这里先把它改成
       一条**真 data URL**，再看 DOM 里是 <img> 还是一坨文本。 */
    console.log("\n13b. 好友换头像（profile-update 广播）");
    const bobRow = () => window.document.querySelector('#friend-list [data-friend="bob"] .avatar');
    const bobInner = () => bobRow()?.innerHTML || "";

    /* 基线：首字应该以文本形式出现，且没有 <img> */
    const bobBefore = bobInner();
    check("基线：短字符串头像渲染成首字文本（不是 <img>）",
      bobBefore.includes("鲍") && !/<img/i.test(bobBefore), `实际「${bobBefore.slice(0, 60)}」`);

    /* 一条「看起来像真图」的 data URL。故意做长 —— 乱码症状只在长串上才暴露。 */
    const fakeImg = "data:image/jpeg;base64," + "A".repeat(4000);
    relay._emit("profileUpdate", { userId: "srv-bob", avatar: fakeImg });
    await new Promise((r) => setTimeout(r, 150));

    const after = bobInner();
    const isImg = /<img/i.test(after) && after.includes("data:image/jpeg;base64,");
    check("收到 profile-update 后该好友头像换成 <img>（不刷新页面就同步）", isImg,
      isImg ? "" : `实际「${after.slice(0, 80)}」`);
    /* ★ 这条就是「很长的乱码」的反向断言：
       若渲染层把 data URL 当文本塞进 div，innerHTML 里会直接出现那一长串 base64
       而**没有** <img> 标签 —— 用户看到的就是一整屏乱码。 */
    check("data URL 没有被当作文本铺开（乱码症状的反向断言）",
      isImg && !/>\s*data:image/i.test(after), `实际「${after.slice(0, 80)}」`);
    /* 4000 个 A 不该出现在任何可见文本里 */
    const listTextNow = listText();
    check("侧栏可见文本里没有 base64 残渣", !listTextNow.includes("AAAA"), 
      listTextNow.includes("AAAA") ? "列表文本里出现了 base64" : "");

    /* 负例：别人的资料变更不该动到我的好友 */
    relay._emit("profileUpdate", { userId: "srv-ghost", avatar: "鬼" });
    await new Promise((r) => setTimeout(r, 80));
    const stillImg = /<img/i.test(bobInner());
    check("无关人员的资料变更不影响已知好友", stillImg, stillImg ? "" : "被不相干的人改掉了");

    /* 对方撤掉自定义头像 → 退回昵称首字 */
    relay._emit("profileUpdate", { userId: "srv-bob", avatar: "" });
    await new Promise((r) => setTimeout(r, 150));
    const reverted = bobInner();
    check("对方撤掉自定义头像后退回首字（不是空白）",
      !/<img/i.test(reverted) && /鲍|友/.test(reverted), `实际「${reverted.slice(0, 60)}」`);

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

    /* 第 10 节是用 pc 状态**直接**推到 connected，验的是「接通后不撤计时器」；
       这一节走真实链路：对方发回应答报文 → 界面往前走。 */
    console.log("\n15. 对方应答（onCallAnswer）");
    const callStatusText = () => window.document.querySelector("#call-status")?.textContent || "";
    window.__probe.endCall();
    await window.__probe.startCall(false);
    const dialing = !!window.__probe.session() && callStatusText().includes("正在呼叫");
    check("前置：处于呼叫中", dialing, dialing ? "" : `实际「${callStatusText()}」`);

    /* 负例：别人的应答不该影响我这次呼叫 */
    relay._emit("callAnswer", { from: "srv-carol", payload: { sdp: "x" } });
    await new Promise((r) => setTimeout(r, 80));
    const untouched = callStatusText().includes("正在呼叫");
    check("无关人员的应答不会影响我这次呼叫", untouched, untouched ? "" : `实际「${callStatusText()}」`);

    relay._emit("callAnswer", { from: "srv-bob", payload: { sdp: "stub-sdp" } });
    await new Promise((r) => setTimeout(r, 100));
    const connecting = callStatusText();
    const moved = connecting.includes("正在接通") || connecting.includes("通话中");
    check("对方应答后状态从「正在呼叫…」往前走", moved, moved ? "" : `实际「${connecting}」`);

    /* ★ 源码注释特意警告的坑：setRemoteDescription 失败后 pc 常常停在
       connecting，**不会**走到 failed —— 于是界面永远停在「正在接通…」，
       既不报错也不超时。所以这里必须显式收场。 */
    window.__probe.endCall();
    await window.__probe.startCall(false);
    const s3 = window.__probe.session();
    s3.pc.setRemoteDescription = async () => { throw new Error("boom"); };
    window.document.querySelector("#toast").textContent = "S";
    relay._emit("callAnswer", { from: "srv-bob", payload: { sdp: "bad" } });
    await new Promise((r) => setTimeout(r, 150));
    const failedToast = toastText();
    const told = failedToast.includes("通话接通失败");
    check("应答处理失败时明确提示（不会永远停在「正在接通…」）", told,
      told ? "" : `实际「${failedToast}」`);
    const gone = !window.__probe.session();
    check("失败后通话会话被收掉", gone, gone ? "" : "callSession 还在");

    /* 中继错误是一张分派表，失败模式正是「静默失败」——
       什么都不弹，用户以为操作成功了。逐个 code 验一遍。 */
    console.log("\n16. 中继错误提示（不能静默失败）");
    const setToast = (v) => { window.document.querySelector("#toast").textContent = v; };
    const toastIs = (needle) => toastText().includes(needle);

    setToast("S");
    relay._emit("error", { code: "RATE_LIMITED", message: "慢一点" });
    const rate = toastIs("慢一点");
    check("限流时把服务端给的原因说出来", rate, rate ? "" : `实际「${toastText()}」`);

    setToast("S");
    relay._emit("error", { code: "TOO_LARGE" });
    const large = toastIs("过大");
    check("消息过大时提示", large, large ? "" : `实际「${toastText()}」`);

    setToast("S");
    relay._emit("error", { code: "PEER_OFFLINE", message: "对方不在线，文件未送达" });
    /* 文件分片在对方离线时**不会**入队，所以必须明确说没送到，
       否则用户会以为对方已经收到了。 */
    const offline = toastIs("未送达");
    check("对方离线时明确告知文件未送达", offline, offline ? "" : `实际「${toastText()}」`);

    /* 负例：断线类错误已由断线提示覆盖，不该再弹一次 */
    setToast("S");
    relay._emit("error", { code: "NOT_CONNECTED" });
    const noDup = toastText() === "S";
    check("断线类错误不重复弹窗", noDup, noDup ? "" : `实际「${toastText()}」`);
    relay._emit("error", { code: "OFFLINE_DELIVERED" });
    const delegated = toastText() === "S";
    check("离线补投不在这里弹（由 offlineDelivered 处理）", delegated,
      delegated ? "" : `实际「${toastText()}」`);

    console.log("\n17. 离线补投与登录失效");
    setToast("S");
    relay._emit("offlineDelivered", 3);
    const got3 = toastIs("3");
    check("补投时告知补了几条", got3, got3 ? "" : `实际「${toastText()}」`);
    setToast("S");
    relay._emit("offlineDelivered", 0);
    const zero = toastText() === "S";
    check("0 条时不弹窗", zero, zero ? "" : `实际「${toastText()}」`);

    /* UNAUTHORIZED 会顺手清掉 token（等于登出），放最后跑，
       免得影响后面的断言。 */
    setToast("S");
    relay._emit("error", { code: "UNAUTHORIZED" });
    const relogin = toastIs("重新登录");
    check("登录失效时提示重新登录", relogin, relogin ? "" : `实际「${toastText()}」`);

    /* ── 出站探针 ──
       前面各节验的都是「进来的事件 → 界面」。但 onHello 里有两条不变量
       落在**出站方向上**（补发自己的状态 / 重新推公钥），界面上看不见，
       不记下真实发出去的报文就只能靠读代码相信它。 */
    const sent = [];
    for (const name of ["sendStatus", "sendSignal"]) {
      const orig = relay[name].bind(relay);
      relay[name] = (...args) => { sent.push([name, ...args]); return orig(...args); };
    }

    console.log("\n18. 连接建立（onOpen）");
    const dotEl = () => window.document.querySelector("#link-indicator");
    const linkText = () => (window.document.querySelector("#link-text")?.textContent || "").trim();
    /* 基线站在反面：先摆成「离线」，看 open 事件能不能把它翻过来 */
    dotEl().className = "link-indicator is-offline";
    window.document.querySelector("#link-text").textContent = "离线";
    const notOnlineYet = !dotEl().className.includes("is-online");
    check("基线：此刻指示灯不是「已连接」", notOnlineYet,
      notOnlineYet ? "" : `实际「${dotEl().className}」`);
    relay._emit("open");
    const litUp = dotEl().className.includes("is-online");
    check("连上后指示灯切到「已连接」", litUp, litUp ? "" : `实际「${dotEl().className}」`);
    const litText = linkText().includes("已连接");
    check("连上后文字是「已连接」", litText, litText ? "" : `实际「${linkText()}」`);

    /* onHello 是「重连后状态还准不准」的唯一校准点：
       断线期间对方可能下线，只做「置 true」会让旧值一直挂在那儿。 */
    console.log("\n19. 重连后的全量校准（onHello）");
    /* 基线站在反面：两个好友此刻都是 online，正是**断线前**留下的旧值 */
    window.__probe.setState(
      [
        { id: "bob", serverId: "srv-bob", username: "bob", name: "鲍勃", displayName: "鲍勃", avatar: "鲍", online: true, status: "online" },
        { id: "carol", serverId: "srv-carol", username: "carol", name: "卡罗尔", displayName: "卡罗尔", avatar: "卡", online: true, status: "online" },
      ],
      "bob",
    );
    window.localStorage.setItem("habitat_self_status", "away");
    sent.length = 0;
    /* 名单里只有 carol：bob 在断线期间下线了 */
    relay._emit("hello", {
      user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" },
      onlineUsers: ["srv-carol"],
      statuses: { "srv-carol": "away" },
    });
    await new Promise((r) => setTimeout(r, 200));
    const bobAfter = window.__probe.friends().find((f) => f.id === "bob");
    const staleFixed = bobAfter?.online === false;
    check("重连后把**已下线**的好友也置离线（不停在断线前的旧值）", staleFixed,
      staleFixed ? "" : `f.online = ${bobAfter?.online}`);
    const bobOffline = headerText().includes("离线");
    check("重连后会话头跟着改（不只是数据变了）", bobOffline,
      bobOffline ? "" : `实际「${headerText()}」`);

    /* 用服务端下发的状态表，而不是一律按「在线」显示 ——
       否则对方明明选了「离开」，我这边刷新后却显示「在线」。 */
    window.__probe.setState(window.__probe.friends(), "carol");
    const carolAway = headerText().includes("离开");
    check("重连后按服务端状态表显示（对方「离开」就不显示「在线」）", carolAway,
      carolAway ? "" : `实际「${headerText()}」`);
    window.__probe.setState(window.__probe.friends(), "bob");

    /* 用户最初报的那个现象就在这条上：刷新一次页面，「离开」悄悄变回「在线」。 */
    const statusSent = sent.filter((s) => s[0] === "sendStatus").map((s) => s[1]);
    const resent = statusSent.includes("away");
    check("重连后把自己选的状态补发回去（刷新不会让「离开」变回「在线」）", resent,
      resent ? "" : `实际发出「${statusSent.join("、") || "（什么都没发）"}」`);

    /* 「双方都在等对方先发」是这类协议最经典的死锁，
       所以每次重连都要重新推一次公钥，不能靠 keySentTo 去重。
       ⚠️ 前提是「这一轮之前已经推过」：开连那次 hello 已经给 bob 推过一份，
          所以第二轮的名单必须包含 bob —— 否则「推了」可能只是因为本来就没推过，
          缺陷（改成靠 keySentTo 去重）照样能通过。 */
    await new Promise((r) => setTimeout(r, 250));
    sent.length = 0;
    relay._emit("hello", {
      user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" },
      onlineUsers: ["srv-bob", "srv-carol"],
      statuses: { "srv-bob": "online", "srv-carol": "away" },
    });
    await new Promise((r) => setTimeout(r, 300));
    const kxSent = sent.filter((s) => s[0] === "sendSignal" && s[1] === "key-exchange");
    check("每次重连都重新推一次公钥（不靠去重，避免死锁）", kxSent.length > 0,
      kxSent.length > 0 ? "" : "一个 key-exchange 都没发出去");

    console.log("\n20. 密钥交换（onKeyExchange）");
    const kxOnly = () => sent.filter((s) => s[0] === "sendSignal" && s[1] === "key-exchange");
    /* 公钥要经 b64decode，随便给个字符串会在解密前就抛错、
       走回降级分支 —— 失败信息会指向完全不相干的地方。 */
    sent.length = 0;
    relay._emit("keyExchange", { from: "srv-bob", payload: { publicKey: b64("peer-pub-A") } });
    await new Promise((r) => setTimeout(r, 250));
    const replied = kxOnly().length;
    check("收到对方公钥后回执一份（双方都不发 = 死锁）", replied > 0,
      replied > 0 ? "" : "一个回执都没发出去");
    /* 乒乓必须能在第一步就停下来：再收到**同一份**公钥不该再回执 */
    sent.length = 0;
    relay._emit("keyExchange", { from: "srv-bob", payload: { publicKey: b64("peer-pub-A") } });
    await new Promise((r) => setTimeout(r, 250));
    const pingpong = kxOnly().length;
    check("同一份公钥再来一次不再回执（乒乓在第一步就停）", pingpong === 0,
      pingpong === 0 ? "" : `又回了 ${pingpong} 次`);
    /* 对方手里没有我的公钥时（needKey）必须给一份 */
    sent.length = 0;
    relay._emit("keyExchange", { from: "srv-carol", payload: { needKey: true } });
    await new Promise((r) => setTimeout(r, 250));
    const gaveKey = kxOnly().some((s) => s[2] === "srv-carol");
    check("对方索要公钥时给一份（否则它那边永远解不开）", gaveKey,
      gaveKey ? "" : "没有给 carol 发公钥");
    /* 交换失败必须留痕：静默咽掉的话，现象是「消息永远解不开，但没有任何线索」，
       用户只会以为功能坏了。这里给一份连 base64 都解不开的公钥。 */
    relay._emit("keyExchange", { from: "srv-bob", payload: { publicKey: "!!!不是合法 base64!!!" } });
    await new Promise((r) => setTimeout(r, 250));
    const errLog = (window.document.querySelector("#err-log")?.textContent || "").trim();
    const logged = errLog.includes("KX:");
    check("密钥交换失败时留痕（静默咽掉 = 永远解不开却没线索）", logged,
      logged ? "" : `err-log「${errLog.slice(0, 60) || "（空）"}」`);

    console.log("\n21. 通话候选（onCallIce）");
    /* 候选比应答先到是**常态**：主叫在响铃期间（一两秒）就把候选收集完发过来了，
       而被叫那一刻连 pc 都还没建。WebRTC 规定 addIceCandidate 必须在
       setRemoteDescription 之后，早到的必须先攒着 —— 候选**一条只发一次**，
       丢掉不是「等下一批」，是永久丢失，连接只能靠 peer-reflexive 兜底。 */
    window.__probe.endCall();
    await window.__probe.startCall(false);
    setToast("S");
    relay._emit("callIce", { from: "srv-bob", payload: { candidate: { candidate: "stub-early" } } });
    await new Promise((r) => setTimeout(r, 150));
    const earlySess = window.__probe.session();
    const buffered = (earlySess?.pendingCandidates || []).length === 1;
    check("setRemoteDescription 之前到的候选先攒起来（丢掉就是永久丢）", buffered,
      buffered ? "" : `pendingCandidates=${(earlySess?.pendingCandidates || []).length}`);
    const quiet = toastText() === "S";
    check("候选先到时不报错（不是每条失败都值得惊动用户）", quiet,
      quiet ? "" : `实际「${toastText()}」`);

    /* 应答一落地就要把它们真的补加进去 —— 只攒不加等于没修。
       用记录调用的假 addIceCandidate 才能区分「补加了」和「什么都没发生」。 */
    const added = [];
    earlySess.pc.addIceCandidate = async (candidate) => { added.push(candidate); };
    relay._emit("callAnswer", { from: "srv-bob", payload: { sdp: "stub-answer" } });
    await new Promise((r) => setTimeout(r, 150));
    const flushed = added.length === 1 && added[0]?.candidate === "stub-early";
    check("应答落地后把攒下的候选补加进去", flushed,
      flushed ? "" : `实际补加 ${added.length} 条${added[0] ? "：" + added[0].candidate : ""}`);

    /* 已经设过 remoteDescription 之后加候选失败，必须真的走进 catch：
       桩件要真的抛，否则「不报错」就成了「什么都没发生」—— 空断言。 */
    earlySess.pc.addIceCandidate = async () => { throw new Error("boom"); };
    relay._emit("callIce", { from: "srv-bob", payload: { candidate: { candidate: "stub-late" } } });
    await new Promise((r) => setTimeout(r, 150));
    const stillCalling = !!window.__probe.session();
    check("加候选失败不会把通话挂掉", stillCalling, stillCalling ? "" : "通话已被挂断");
    window.__probe.endCall();

    /* ── 被叫侧：响铃期间到的候选必须攒在来电记录上，接听后搬到会话 ──
       这一环最容易漏：候选攒住了、接听也没报错，但没人把它们搬到
       callSession 上，于是全烂在来电记录里，接听后一个都补不上。
       主叫的候选大多在人还在响铃时就发完了（收集一两秒、人接电话好几秒），
       所以这不是边角场景，是**常态**。 */
    setToast("S");
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 100));
    relay._emit("callIce", { from: "srv-bob", payload: { candidate: { candidate: "stub-ring" } } });
    await new Promise((r) => setTimeout(r, 100));
    const offerNow = window.__probe.offer();
    const ringBuffered = (offerNow?.pendingCandidates || []).length === 1;
    check("响铃期间（还没接听）的候选攒在来电记录上", ringBuffered,
      ringBuffered ? "" : `pendingCandidates=${(offerNow?.pendingCandidates || []).length}`);
    /* 接听：jsdom 里 getUserMedia / RTCPeerConnection 都是桩件，能走通。 */
    window.__iceAdded = [];
    await window.__probe.accept();
    await new Promise((r) => setTimeout(r, 250));
    /* 判据是**真的加进去了**，不是「数组里还剩着」——
       补加成功后 pendingCandidates 会被清空，看剩余量分不清
       「补上了」和「压根没搬过来」。 */
    const candCarried = (window.__iceAdded || []).some((c) => c?.candidate === "stub-ring");
    check("接听时把响铃期间攒的候选搬到会话上（否则永远补不上）", candCarried,
      candCarried ? "" : `实际加进去 ${window.__iceAdded.length} 条：${JSON.stringify(window.__iceAdded)}`);
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 60));

    /* ── 主叫侧：**双击呼叫按钮**不能泄漏设备 ──
       `startCall` 的守卫是同步的 `if (callSession)`，而 callSession 要等
       getUserMedia（几百 ms 到两秒）**之后**才建起来。
       在这段窗口里再点一次，两道守卫都还没生效 ——
       于是一个在途流被 `pendingLocalStream` 覆盖，**再没人 stop**，
       用户只打了一通电话，麦克风却一直亮。

       判据：开始时不许有活着的流，结束后也不许有（两通都收场了）。 */
    const gmSave2 = window.navigator.mediaDevices.getUserMedia;
    window.navigator.mediaDevices.getUserMedia = async () => {
      const st = { stopped: false };
      (window.__streams ||= []).push(st);
      const mk = (kind) => ({ kind, enabled: true, stop() { st.stopped = true; } });
      const tracks = [mk("audio")];
      return {
        getTracks: () => tracks,
        getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
        getVideoTracks: () => [],
        addTrack: (t) => tracks.push(t),
      };
    };
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 60));
    const liveBeforeDouble = window.__probe.liveStreams();
    const totalBeforeDouble = window.__probe.totalStreams();
    /* 不 await：模拟「手指连点两下」，两次调用在途重叠 */
    const p1 = window.__probe.startCall(false);
    const p2 = window.__probe.startCall(false);
    await Promise.allSettled([p1, p2]);
    await new Promise((r) => setTimeout(r, 150));
    const openedByDouble = window.__probe.totalStreams() - totalBeforeDouble;
    const liveDouble = window.__probe.liveStreams() - liveBeforeDouble;
    check("双击呼叫按钮不会开出两路设备（同时只允许一路）", openedByDouble <= 1,
      `开了 ${openedByDouble} 路流（期望 ≤ 1），当前活着 ${liveDouble} 路`);
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    const leakedDouble = window.__probe.liveStreams() - liveBeforeDouble;
    check("双击呼叫后设备全部释放（不会残留一路亮着的麦克风）", leakedDouble === 0,
      `结束后仍有 ${leakedDouble} 路流活着（期望 0）`);

    /* 被叫侧同一个洞：连点两下「接听」。
       守卫 `if (!incomingOffer)` 要等接听**走完**才失效（几百 ms 到两秒），
       这期间的第二次点击会被当成一次独立接听。
       这里刻意让权限停在 prompt（不触发预取），
       这样两次接听都必须走「现取」—— 才会走到会被覆盖的那条路。 */
    window.__probe.setPerm("prompt");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 60));
    const liveBeforeDoubleAccept = window.__probe.liveStreams();
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const totalBeforeDoubleAccept = window.__probe.totalStreams();
    /* 不 await：模拟手指连点两下 */
    const a1 = window.__probe.accept();
    const a2 = window.__probe.accept();
    await Promise.allSettled([a1, a2]);
    await new Promise((r) => setTimeout(r, 200));
    const openedByDoubleAccept = window.__probe.totalStreams() - totalBeforeDoubleAccept;
    check("连点「接听」也只开一路设备", openedByDoubleAccept >= 1 && openedByDoubleAccept <= 1,
      `开了 ${openedByDoubleAccept} 路流（期望恰好 1 —— 0 说明接听压根没走通，接不通的断言等于没测）`);
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    const leakedDoubleAccept = window.__probe.liveStreams() - liveBeforeDoubleAccept;
    check("连点「接听」后设备全部释放", leakedDoubleAccept === 0,
      `结束后仍有 ${leakedDoubleAccept} 路流活着（期望 0）`);
    window.__probe.setPerm("granted");
    window.navigator.mediaDevices.getUserMedia = gmSave2;

    /* ── 在途期间来了新来电 ──
       `startCall` / `acceptIncomingCall` 现在有在途锁，但 `onCallOffer`
       判断「忙不忙」只看 `callSession` —— 而它在**在途期间还是 null**。
       于是「我正在建通话（还没建好）」时进来的来电不会被当成忙线，
       反而会走「顶掉上一个来电」那条路：覆盖 incomingOffer、
       重设预取、重新响铃。用户视角：「点了接听 → 界面突然变成
       另一个人的来电」，而已开出的那路设备从此没人管。 */
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    const liveBeforeInflight = window.__probe.liveStreams();
    const totalBeforeInflight = window.__probe.totalStreams();
    /* 挂起取流，把「主叫建通话」卡在途中 */
    window.__probe.openGate();
    const inflight = window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 80));
    const inflightNow = !!window.__probe.pendingStream() || window.__probe.gateSize() > 0;
    /* 在建通话的途中，来一通别人的来电 */
    relay._emit("callOffer", { from: "srv-carol", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const offeredDuringSetup = !!window.__probe.offer();
    /* 放行在途那一路，让整个流程跑完 */
    window.__probe.releaseGate(0);
    await new Promise((r) => setTimeout(r, 60));
    window.__probe.releaseGate(0);
    await Promise.allSettled([inflight]);
    await new Promise((r) => setTimeout(r, 200));
    window.__probe.closeGate();
    check("建立通话的途中来新来电不会被当成「空闲」（否则界面被顶掉）",
      !inflightNow || !offeredDuringSetup,
      `在途=${inflightNow}，在途期间被当空闲接受了来电=${offeredDuringSetup}`);
    window.__probe.decline();
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 100));
    const leakedInflight = window.__probe.liveStreams() - liveBeforeInflight;
    check("在途期间来新来电后设备全部释放", leakedInflight === 0,
      `仍有 ${leakedInflight} 路流活着（期望 0）；本轮共开 ${window.__probe.totalStreams() - totalBeforeInflight} 路`);

    /* ── 语音通话中开摄像头（会现取一路摄像头）──
       这条路径前面从没被断言过。它有个容易出错的点：
       `camStream` 是**局部变量**，只把 video track 挂进 localStream 之后
       就没人持有它了 —— 而 MediaStream 被 GC 时**不会自动停 track**，
       摄像头指示灯会一直亮。判断依据只能是「流是否被显式 stop」，
       所以这里数**活着的流**：通话结束时不该有任何一路活着。 */
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    const liveBeforeCam = window.__probe.liveStreams();
    const totalBeforeCam = window.__probe.totalStreams();
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 150));
    const sessBeforeCam = window.__probe.session();
    const camWasOn = !!sessBeforeCam?.camOn;
    window.__probe.camToggle();
    await new Promise((r) => setTimeout(r, 200));
    const sessAfterCam = window.__probe.session();
    const camNowOn = !!sessAfterCam?.camOn;
    const videoTracks = sessAfterCam?.localStream?.getVideoTracks?.().length || 0;
    check("语音通话中点摄像头能真的打开（现取一路并挂上）",
      camWasOn === false && camNowOn === true && videoTracks >= 1,
      `开前 camOn=${camWasOn}，开后 camOn=${camNowOn}，video track=${videoTracks} 条`);
    /* 再点一次关掉，然后挂断 —— 所有设备都必须释放 */
    window.__probe.camToggle();
    await new Promise((r) => setTimeout(r, 120));
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 150));
    const leakedCam = window.__probe.liveStreams() - liveBeforeCam;
    check("通话中开过摄像头后，挂断时设备全部释放（摄像头灯不会一直亮）",
      leakedCam === 0,
      `仍有 ${leakedCam} 路流活着（期望 0）；本轮共开 ${window.__probe.totalStreams() - totalBeforeCam} 路`);

    /* ── 被叫中途开摄像头：视频方向必须是 sendrecv（否则对方永远看不到）──
       真实的用户反馈：**手机（被叫）中途开摄像头，电脑端看不到画面；
       反过来电脑开、手机能看到** —— 一半通一半不通。

       根因在**方向**而非轨道：被叫手上没有 video track 时，
       浏览器生成 answer 会把那条 video m-line 自动降级成 `recvonly`（只收不发）。
       方向一旦写进 SDP 就锁死了（本项目没有 renegotiation），
       `replaceTrack` 也改不回来 —— 实测 0 帧。
       主叫侧则是自己定的 sendrecv，所以能发 —— 这正是那个不对称的来源。

       修法：被叫必须赶在 `createAnswer` **之前**把方向写回 sendrecv。
       answer 之后再设无效（那只是本地属性，不会重新协商）。

       断言两层：
         (a) answer 生成那一刻的方向必须已是 sendrecv —— 时机对了才有效果；
         (b) 中途开摄像头时，replaceTrack 必须落在**已协商**的那条 transceiver 上，
             不能命中 mid:null 的孤儿（孤儿上换轨道静默无效）。 */
    console.log("\n20c. 被叫中途开摄像头（视频方向 + transceiver 选择）");
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    /* 关掉预取，让接听走「现取」路径 —— 更接近真实用户的第一次通话 */
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.accept();
    await new Promise((r) => setTimeout(r, 200));

    const answerDir = window.__probe.answerVideoDirection();
    check("被叫的 answer 里视频方向是 sendrecv（recvonly 会让画面永远发不出去）",
      answerDir === "sendrecv",
      `answer 生成时视频方向=${answerDir}（期望 sendrecv；recvonly 说明改得太晚或没改）`);

    /* 被叫侧不该有 mid:null 的孤儿 video transceiver ——
       那是被叫预占出来的、永远进不了 SDP 的东西，
       留着只会去干扰 transceiver 的查找。 */
    const txsAfterAccept = window.__probe.transceivers();
    const orphanVideo = txsAfterAccept.filter((t) => t.mid === null && t.recvKind === "video").length;
    check("被叫不预占 video transceiver（预占的永远是进不了 SDP 的孤儿）",
      orphanVideo === 0,
      `有 ${orphanVideo} 条 mid:null 的 video transceiver；全部=${JSON.stringify(txsAfterAccept)}`);

    /* 开摄像头：replaceTrack 必须换到**已协商**的那条上 */
    window.__probe.camToggle();
    await new Promise((r) => setTimeout(r, 220));
    const txsAfterCam = window.__probe.transceivers();
    /* ⚠️ 判据必须**限定 video** —— 第一版只写了 `t.mid !== null && t.senderHasTrack`，
       结果本地麦克风那条 audio transceiver 恒满足它（通话一开始就带轨），
       断言永远为真。D71（拿到 sender 却不 replaceTrack）因此一直「没抓到」，
       被当成「断言无效」，实际是**这条断言根本没在验视频**。
       这类「判据挑得不对 → 断言恒真」和「桩件比真实实现聪明」是同一个坑。 */
    const negotiatedVideoWithTrack = txsAfterCam
      .filter((t) => t.mid !== null && t.recvKind === "video" && t.senderHasTrack).length;
    const orphanWithTrack = txsAfterCam.filter((t) => t.mid === null && t.senderHasTrack).length;
    check("中途开摄像头时，轨道换到已协商的 transceiver 上（换到孤儿上对方收不到）",
      negotiatedVideoWithTrack >= 1 && orphanWithTrack === 0,
      `已协商的 video 且带轨=${negotiatedVideoWithTrack}，孤儿带轨=${orphanWithTrack}；全部=${JSON.stringify(txsAfterCam)}`);

    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 150));

    /* ── 主叫侧对照：也要预占（自己的 offer 里得先有 video m-line）── */
    console.log("\n20d. 主叫预占 video transceiver（offer 里先有 m-line）");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 150));
    const callerTxs = window.__probe.transceivers();
    const callerPrealloc = callerTxs.filter((t) => t.recvKind === "video").length;
    check("主叫语音通话会预占一路 video transceiver（offer 里先有 m-line 才能中途换摄像头）",
      callerPrealloc >= 1,
      `主叫侧 video transceiver=${callerPrealloc} 条；全部=${JSON.stringify(callerTxs)}`);
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));

    /* ── 远端画面：ontrack 只能「并」，绝不能整体覆盖 ──
       用户反馈的第二半：「对方开了摄像头，我这边看不到画面」。
       实测复现出的时序是（真浏览器，56 帧在解码但元素里没这条轨）：

         ontrack #1  video  streams=0（replaceTrack 换的轨不带 stream）
                     → 走追加，srcObject=[video]
         ontrack #2  audio  streams=1
                     → 旧写法 `srcObject = streams[0]` 一句覆盖，
                       把刚挂上的 video 抹掉，只剩 [audio] → 用户看不到画面

       病灶是「音视频分两路到、携带的 stream 信息不对称」，
       谁先到取决于浏览器与协商结果 —— 所以两端表现不一致，
       正是「一半通一半不通」。断言必须按**真实到达顺序**复现。 */
    console.log("\n20e. 远端画面挂载（ontrack 必须合并，不能覆盖；音视频必须分流）");
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 150));

    /* ① 复现真实顺序：video 先到（不带 stream），audio 后到（带 stream） */
    window.__probe.trackEvent("video", { withStream: false });
    const afterVideo = window.__probe.remoteTracks();
    window.__probe.trackEvent("audio", { withStream: true });
    const afterAudio = window.__probe.remoteTracks();
    check("对端先来 video（无 stream）再来 audio（带 stream）时，视频不被抹掉",
      afterVideo.video.includes("video") && afterAudio.video.includes("video"),
      `video 后=[${afterVideo.video}]，audio 后=[${afterAudio.video}]（期望视频轨始终在 video 元素上）`);

    /* ①b ⭐ 音频必须落到**独立**的 audio 元素上。
       这是「语音通话接通了却没声音，开了摄像头才有声音」的根因修复：
       没有视频轨的 <video> 在移动端浏览器（Safari / 微信内置）会被当成
       「不可见的媒体」而静默拒绝播放 —— 声音明明到了，就是不响。
       把音频分流到 <audio> 才绕开这条限制。 */
    check("音频被分流到独立的 #call-remote-audio 元素",
      afterAudio.audio.includes("audio") && !afterAudio.video.includes("audio"),
      `audio 元素=[${afterAudio.audio}]，video 元素=[${afterAudio.video}]（期望音频只在 audio 元素上）`);

    /* ② 反过来：audio 先到（带 stream）、video 后到（不带）——
          两端到达顺序可能不同，两个方向都必须成立 */
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 150));
    window.__probe.trackEvent("audio", { withStream: true });
    const revAfterAudio = window.__probe.remoteTracks();
    window.__probe.trackEvent("video", { withStream: false });
    const revAfterVideo = window.__probe.remoteTracks();
    check("对端先来 audio 再来 video 时，两条轨都还在（到达顺序无关）",
      revAfterAudio.audio.includes("audio") && revAfterVideo.audio.includes("audio")
      && revAfterVideo.video.includes("video"),
      `audio 后=[audio:${revAfterAudio.audio} video:${revAfterVideo.video}]，video 后=[audio:${revAfterVideo.audio} video:${revAfterVideo.video}]`);

    /* ③ 同一条轨重复上报（浏览器可能对同一轨多次触发）不能重复添加。
       ⚠️ 必须在**干净的会话**里测：上一段（②）留下的 video 轨还挂在
       srcObject 上，直接接着测会把「上一段的 video + 本段的 video」
       数成 2，误判成「重复挂载」—— 第一版就是这么写的，
       实测报「video 轨数量=2」，差点把它当成真 bug 去改实现。
       **断言的环境必须是干净的**，否则数出来的是历史残留。 */
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 150));
    const tracksBeforeDup = window.__probe.remoteVideoTracks().length;
    window.__probe.trackEvent("video", { withStream: false, id: "dup-video-1" });
    const afterFirstDup = window.__probe.remoteVideoTracks();
    window.__probe.trackEvent("video", { withStream: false, id: "dup-video-1" });
    const afterDup = window.__probe.remoteVideoTracks();
    check("同一条轨重复上报不会重复挂载（幂等）",
      afterDup.filter((k) => k === "video").length === 1,
      `首次后=[${afterFirstDup}]，重复后=[${afterDup}]；期望 video 只 1 条（会话初始 ${tracksBeforeDup} 条）`);

    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));

    /* ── 语音通话中对方开了摄像头：压在人脸上的那层必须让开 ──
       `.call-center`（头像 + 名字）是绝对定位叠在远端视频**之上**的
       （DOM 里排在 `#call-remote-video` 后面 → 后出现的在上层），
       默认 top:16vh，手机横屏被挪到 top:16px —— 都正好盖在对方人脸位置。

       漏掉的场景是**语音通话中途来画面**：
       发起视频通话时会藏头像，但「语音通话里对方自己开了摄像头」时
       没有任何代码去收掉这层 → 用户看到的是「画面出来了，可正中间
       还是压着一个头像和名字，把脸挡住了」。
       （代码里 `call-center` 出现 0 次，这层从来没有被控制过。） */
    console.log("\n20f. 语音通话中途来画面时，压在人脸上的层要让开");
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.startCall(false);           /* 语音通话：video=false */
    await new Promise((r) => setTimeout(r, 150));

    /* 纯语音阶段：这层该在（没画面可看，头像和名字就是内容） */
    const voicePhase = window.__probe.overlayPieces();
    check("纯语音通话时头像与名字可见（此时它就是通话内容）",
      voicePhase.centerExists === true && voicePhase.faceLayerGone === false,
      `容器在=${voicePhase.centerExists}，让开=${voicePhase.faceLayerGone}（期望 在=true / 让开=false）`);

    /* 对端中途开摄像头 → 来了 video 轨 */
    window.__probe.trackEvent("video", { withStream: false });
    await new Promise((r) => setTimeout(r, 60));
    const afterRemoteVideo = window.__probe.overlayPieces();
    check("对端中途开摄像头后，头像与名字让开（别挡住对方的脸）",
      afterRemoteVideo.centerExists === true && afterRemoteVideo.faceLayerGone === true,
      `画面来了但让开=${afterRemoteVideo.faceLayerGone}（期望 true）；` +
      `容器在=${afterRemoteVideo.centerExists}`);

    /* 重复收到轨道上报（浏览器可能多次触发）—— 这层不能又被放回来 */
    window.__probe.trackEvent("video", { withStream: false, id: "same-video" });
    const afterRepeat = window.__probe.overlayPieces();
    check("重复收到视频轨不会把挡脸层又放回来",
      afterRepeat.faceLayerGone === true,
      `让开=${afterRepeat.faceLayerGone}（期望 true）`);

    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));

    /* 视频通话（一开始就带画面）：这层从头就该是藏着的 */
    /* 视频通话：**发起阶段**还没有远端画面（对方没接），这层该在 ——
       它显示「正在呼叫 + 对方名字」，正是这一刻用户唯一需要看的信息。
       远端画面到达之后才该让开（下面模拟一个 video 轨）。 */
    console.log("\n20g. 视频通话：呼叫中显示名字，画面到了才让开");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.startCall(true);            /* 视频通话：video=true */
    await new Promise((r) => setTimeout(r, 150));
    const callingPhase = window.__probe.overlayPieces();
    check("视频通话呼叫中仍显示对方名字与状态（这时还没有画面）",
      callingPhase.centerExists === true && callingPhase.faceLayerGone === false,
      `让开=${callingPhase.faceLayerGone}（期望 false —— 还没画面，名字要看得见）`);

    /* 远端画面到达 → 让开 */
    window.__probe.trackEvent("video", { withStream: false });
    await new Promise((r) => setTimeout(r, 60));
    const videoConnected = window.__probe.overlayPieces();
    check("视频通话收到远端画面后，头像与名字让开",
      videoConnected.faceLayerGone === true,
      `让开=${videoConnected.faceLayerGone}（期望 true）`);

    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));

    /* ── 复位：来过得画面之后再打语音通话，头像必须回来 ──
       「让开」是给有画面的通话用的状态，但它不能**粘住** ——
       上一通对方开过摄像头 → 挂断 → 再打一通纯语音，
       这层若还留着 hidden，用户看到的是**空的通话界面**：
       没有画面（语音通话本来就没有），也没有头像和名字（被藏住了），
       只剩一个「正在呼叫…」和几个按钮 —— 完全不知道在跟谁通话。
       这正是本项目最爱踩的「修一个坏一个」。 */
    console.log("\n20h. 挡脸层不能粘住（来过得画面之后再打语音，头像要回来）");
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    await window.__probe.startCall(true);            /* 先来一通视频通话 */
    await new Promise((r) => setTimeout(r, 150));
    window.__probe.trackEvent("video", { withStream: false });   /* 有画面 → 让开 */
    await new Promise((r) => setTimeout(r, 60));
    const stickyBefore = window.__probe.overlayPieces();
    window.__probe.endCall();                        /* 挂断 */
    await new Promise((r) => setTimeout(r, 120));
    await window.__probe.startCall(false);           /* 再打一通**纯语音** */
    await new Promise((r) => setTimeout(r, 150));
    const voiceAgain = window.__probe.overlayPieces();
    check("上一通有过画面、这通是语音：头像与名字必须回来（否则界面全空）",
      stickyBefore.faceLayerGone === true && voiceAgain.faceLayerGone === false,
      `上一通让开=${stickyBefore.faceLayerGone}（期望 true）；` +
      `新语音通话让开=${voiceAgain.faceLayerGone}（期望 false —— 该显示头像和名字）`);

    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));

    /* ── 本地摄像头轨被系统切断（手机来电抢占 / 别的应用抢相机 / 拔出）──
       这条轨变 ended 时**不抛异常、不报错**，本地小窗随即黑屏或卡住最后一帧。
       用户看到的是「画面不动了」，但按钮还亮着「关闭摄像头」，
       再点一下以为要关、其实什么都没发生 —— 典型的静默失效。
       全项目此前**没有任何 onended / onmute 监听**（grep 无结果），
       所以这里先写断言把真实行为固定下来。 */
    console.log("\n20i. 本地摄像头被系统夺走时，按钮与画面要跟上");
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    /* 记下**进入本场景前**的存活流数 —— 挂断后要回到这个水平，
       不能直接和 0 比（前面的场景可能留了底），也不能事后取基线（那时已经变了）。 */
    const liveBeforeKillScene = window.__probe.liveStreams();
    await window.__probe.startCall(false);           /* 先语音通话 */
    await new Promise((r) => setTimeout(r, 150));
    await window.__probe.toggleCamera();             /* 中途开摄像头 */
    await new Promise((r) => setTimeout(r, 150));
    const camBefore = window.__probe.localVideoState();
    check("中途开摄像头后本地流里有一条活着的 video 轨（前置条件）",
      camBefore.count === 1 && camBefore.ended === 0 && camBefore.camOn === true,
      `轨数=${camBefore.count} ended=${camBefore.ended} camOn=${camBefore.camOn}`);

    const killed = window.__probe.killLocalVideoTrack();
    await new Promise((r) => setTimeout(r, 120));
    const camAfter = window.__probe.localVideoState();
    /* 轨被夺走后 camOn 必须跟着翻回 false ——
       否则按钮显示「关闭摄像头」（好像还开着），但按下去只是把
       一条已经死掉的轨 enabled 设成 true，画面永远不会回来。 */
    check("轨被系统切断后，camOn 跟着复位（按钮别停在「关闭摄像头」）",
      camAfter.camOn === false,
      `切断了 ${killed} 条轨，camOn 现在=${camAfter.camOn}（期望 false）`);

    /* 用户再点一次「摄像头」必须能**重新拿到设备**，而不是对死轨空转 */
    const gmBeforeRecover = window.__probe.totalStreams();
    await window.__probe.toggleCamera();
    await new Promise((r) => setTimeout(r, 180));
    const camRecovered = window.__probe.localVideoState();
    const reopened = window.__probe.totalStreams() - gmBeforeRecover;
    check("再点「摄像头」能重新开设备（不是对已死的轨空转）",
      reopened >= 1 && camRecovered.camOn === true,
      `重新获取设备 ${reopened} 次（期望 ≥1）；camOn=${camRecovered.camOn}（期望 true）`);

    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));
    const leakedAfterKill = window.__probe.liveStreams() - liveBeforeKillScene;
    check("设备被切断后挂断，没有残留活着的流",
      leakedAfterKill <= 0,
      `净增 ${leakedAfterKill} 路流（期望 ≤0；场景开始时 ${liveBeforeKillScene} 路）`);

    /* ── 20j. 前后摄像头切换 ──
       为什么必须有这组断言：切换最容易的写法是
       `track.applyConstraints({ facingMode: "environment" })` ——
       它在多数实现里被当成**软约束**，设备不换、也不报错。
       本地画面看着「切了」（其实就是同一路流），对端一帧新东西都收不到。
       整个功能是**静默失效**的典型，光靠读代码和点几下都发现不了。
       所以判据必须落在三件可观测的事上：
         ① 真的重新调了 getUserMedia，且带的就是目标朝向
         ② 新的轨真的换到了**已协商**（mid !== null）的 transceiver 上
         ③ 旧轨被 stop 掉、localStream 里不留旧轨 */
    console.log("\n20j. 前后摄像头切换（重新取流 + 换到已协商通道 + 释放旧设备）");
    window.__probe.setPerm("granted");
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 80));
    window.__camCount = 2;                        /* 有前后两颗摄像头 */
    const liveBeforeSwitch = window.__probe.liveStreams();

    await window.__probe.startCall(true);          /* 视频通话 */
    /* 等异步探针（enumerateDevices）返回并重绘 —— 不等的话按钮还是 hidden，
       断言会因为「还没显示」而红，那是测试时序问题，不是产品问题。 */
    await new Promise((r) => setTimeout(r, 250));

    /* ① 设备数 ≥2 时，按钮要放出来 —— 探针是异步的，必须等它回来
       （初始 multiCam=false → 按钮 hidden → 不重绘就永远不出现）。 */
    const btnHidden2 = window.__probe.switchBtnHidden();
    check("有两颗摄像头时，切换按钮会显示出来（异步探测后必须重绘）",
      btnHidden2 === false,
      `hidden=${btnHidden2}（期望 false；若为 true 说明探完没重绘）`);
    check("会话上缓存了「多摄像头」这个判断（避免每次重绘都异步查）",
      window.__probe.camFacing().multiCam === true,
      `multiCam=${window.__probe.camFacing().multiCam}`);

    /* ② 点一下 —— 从「前置」切到「后置」 */
    const facingBefore = window.__probe.camFacing();
    check("视频通话初始朝向前置（前置条件）",
      facingBefore.session === "user" || facingBefore.session === null,
      `session.camFacing=${facingBefore.session}`);

    /* ⚠️ 基线必须取在**通话建立之后** —— 取在 startCall 之前的话，
       通话自己那次 getUserMedia 也被算进增量，「有没有重新取流」恒为真，
       这条断言就永远抓不到「用 applyConstraints 假装切换」的写法（实测漏过 D80）。 */
    const gmBeforeSwitch = window.__probe.gmCount();
    /* 切换**前**那条 video transceiver 上挂的是哪条轨 —— 换完要和它比。
       「上面有没有轨」在切换前后都是 true，只有比身份才验得出换没换。 */
    const tidBefore = window.__probe.negotiatedVideoSender()?.trackId || null;
    const clicked = window.__probe.clickSwitchCam();
    check("切换按钮存在且可点（前置条件）", clicked === true);
    await new Promise((r) => setTimeout(r, 250));

    const calls = window.__probe.gmCalls();
    const lastCall = calls[calls.length - 1];
    const switchGmDelta = window.__probe.gmCount() - gmBeforeSwitch;
    check("切换真的重新调了 getUserMedia（不是对旧轨空转）",
      switchGmDelta >= 1,
      `本次新增取流 ${switchGmDelta} 次（期望 ≥1）`);
    check("请求的朝向是后置（environment），不是照搬上次的前置",
      lastCall?.facing === "environment",
      `实际 facingMode=${lastCall?.facing}（若为 null 说明没带朝向，等于没切）`);
    /* ⚠️ 关键：切换**不能**走 callStreamConstraints —— 那条路会把上次记住的
       deviceId 作为 ideal 带上，而 deviceId 的优先级高于 facingMode，
       结果就是「请求后置、拿到的还是那台前置」。 */
    check("切换请求里没有夹带 deviceId（否则朝向会被它压过去）",
      !lastCall?.deviceId,
      `实际 deviceId=${lastCall?.deviceId}`);

    /* ③ 新的轨换到**已协商**的 transceiver 上。
       ⚠️ 判据必须落在**轨的身份变了**，不能只查「上面有轨」——
       切换前那条 video transceiver 上**本来就挂着旧轨**，
       只查 hasTrack 恒为真，换没换根本分不出来
       （实测：把新轨错换到 audio 通道上，这条断言照样通过）。 */
    const senderAfter = window.__probe.negotiatedVideoSender();
    check("新轨挂在已协商的 video transceiver 上（mid 非 null，不是孤儿）",
      !!senderAfter && senderAfter.mid !== null && senderAfter.hasTrack === true,
      `mid=${senderAfter?.mid} hasTrack=${senderAfter?.hasTrack}`);
    check("换上去的是**新**轨（sender 上的轨身份确实变了，不是原地不动）",
      !!tidBefore && !!senderAfter?.trackId && senderAfter.trackId !== tidBefore,
      `切换前轨 id=${tidBefore}，切换后=${senderAfter?.trackId}（相同＝压根没换）`);

    /* ④ 会话朝向 + 本机偏好都更新了 */
    const facingAfter = window.__probe.camFacing();
    check("会话记录的朝向更新成后置",
      facingAfter.session === "environment",
      `session.camFacing=${facingAfter.session}（期望 environment）`);
    check("本机偏好也存了（下次开摄像头直接用上次那颗）",
      facingAfter.stored === "environment",
      `localStorage=${facingAfter.stored}`);

    /* ⑤ 本地流里只剩新轨，旧轨被停掉 —— 否则摄像头灯一直亮 */
    const localState = window.__probe.localVideoState();
    check("localStream 里只剩一条 video 轨（旧轨被摘掉）",
      localState.count === 1,
      `实际 ${localState.count} 条（>1 说明旧轨还挂在流里）`);

    /* ⑥ 再点一次切回前置 —— 双向都要验，只验一个方向会漏掉「单向往返」的写法 */
    await window.__probe.clickSwitchCam();
    await new Promise((r) => setTimeout(r, 250));
    const calls2 = window.__probe.gmCalls();
    const lastCall2 = calls2[calls2.length - 1];
    check("再切一次请求的是前置（user），朝向能来回切",
      lastCall2?.facing === "user",
      `实际 facingMode=${lastCall2?.facing}`);
    const facingBack = window.__probe.camFacing();
    check("切回后会话朝向前置",
      facingBack.session === "user", `session.camFacing=${facingBack.session}`);

    /* ⑦ 设备只有一颗时，按钮不该出现 —— 点了毫无反应比没按钮更让人困惑。
       （这条同时是「按钮显隐确实由设备数驱动」的反向证据：
       上一段两颗时显示、这一段一颗时隐藏。） */
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));
    window.__camCount = 1;
    await window.__probe.startCall(true);
    await new Promise((r) => setTimeout(r, 250));
    const btnHidden1 = window.__probe.switchBtnHidden();
    check("只有一颗摄像头时，切换按钮保持隐藏",
      btnHidden1 === true,
      `hidden=${btnHidden1}（期望 true）`);
    window.__camCount = 2;                          /* 还原，别影响后续场景 */
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));
    const leakedAfterSwitch = window.__probe.liveStreams() - liveBeforeSwitch;
    check("切换来回之后挂断，没有残留活着的流（旧设备都放掉了）",
      leakedAfterSwitch <= 0,
      `净增 ${leakedAfterSwitch} 路流（期望 ≤0；场景开始时 ${liveBeforeSwitch} 路）`);

    /* ── 20k. 麦克风被系统夺走：必须让用户知道，并一键重连 ──
       这是本项目**最危险的一处静默失效**（真浏览器实测，见 PITFALLS F 区）：
       切断音频轨后双方 connectionState 仍是 connected，对端轨状态看着完全正常，
       于是「说话的人以为还在说、听的人以为对方没开口」—— 两边界面都没异常。
       所以这节的判据全落在**可观测的界面与协议动作**上，不看代码里有没有写：
         · 常驻提示条有没有出来（用 toast 就验不到 —— 它 2.6 秒就没了）
         · 静音按钮有没有明说不可用（否则用户会反复点一个没用的按钮）
         · 对端有没有被通知停止等这一路（replaceTrack(null)）
         · 重连有没有真的重新取麦、换到**已协商**的 audio 通道
         · 重连时**不能**误碰视频轨（用户可能正开着摄像头） */
    console.log("\n20k. 麦克风被夺走（必须让用户知道 + 一键重连）");

    /* 这一节要一条干净的会话 —— 上一节结束时已 endCall，这里重新起一通。
       基线取在**通话建立之后**（同 20j 的教训：取在之前会把通话自己那次
       取流算进增量，让「有没有重新取流」恒为真）。 */
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 250));
    const micSess = window.__probe.session();
    check("通话已建立（前置条件）", !!micSess, micSess ? "" : "没有会话，后面全是假绿");

    const micAudioBefore = window.__probe.localAudio();
    check("本机有可用的音频轨（前置条件）", micAudioBefore.length > 0 && micAudioBefore.every((t) => t.readyState === "live"),
      JSON.stringify(micAudioBefore));
    check("此时没有提示条（正常通话不该弹东西）",
      window.__probe.callNotice()?.visible === false,
      `visible=${window.__probe.callNotice()?.visible}`);

    /* ★ 把音频轨弄成「被系统夺走」（ended 这条路） */
    window.__probe.killLocalAudioTrack("ended");
    await new Promise((r) => setTimeout(r, 120));

    const notice = window.__probe.callNotice();
    check("麦克风被夺走后弹出**常驻**提示条（不是一闪而过的 toast）",
      notice && notice.visible === true,
      notice ? `visible=${notice.visible}` : "找不到提示条节点");
    check("提示条说的是**用户处境**，不是技术名词",
      !!notice && /听不到|麦克风/.test(notice.text) && !/transceiver|getUserMedia|readyState/.test(notice.text),
      notice ? `"${notice.text}"` : "");
    check("提示条上给了「能照做的动作」（只说坏了不给办法，用户只能挂断重拨）",
      !!notice && !!notice.actionLabel,
      notice ? `actionLabel=${notice.actionLabel}` : "");
    check("静音按钮明说不可用（不再假装还能静音，用户不会反复点）",
      window.__probe.muteButton()?.unusable === true,
      JSON.stringify(window.__probe.muteButton()));
    check("对端被通知停止等这一路（已协商 audio 通道上的 sender 已置空）",
      window.__probe.negotiatedAudioSender()?.hasTrack === false,
      JSON.stringify(window.__probe.negotiatedAudioSender()));

    /* ★ 「暂时被占」这条路（Safari/iOS 系统来电）—— 轨仍是 live，
       只认 readyState 的实现会在这里漏掉，所以必须单独验一遍。 */
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 250));
    window.__probe.killLocalAudioTrack("muted");
    await new Promise((r) => setTimeout(r, 120));
    check("轨只是被 muted（readyState 仍 live）时也要提示 —— 只认 ended 会漏掉系统来电这一大类",
      window.__probe.callNotice()?.visible === true,
      `visible=${window.__probe.callNotice()?.visible}，轨=${JSON.stringify(window.__probe.localAudio())}`);

    /* ★ 设备自己恢复（系统来电结束）→ 提示条要撤掉 */
    window.__probe.reviveLocalAudioTrack();
    await new Promise((r) => setTimeout(r, 120));
    check("设备自己恢复后提示条撤掉（否则用户以为还得手动处理，白重拨一次）",
      window.__probe.callNotice()?.visible === false,
      `visible=${window.__probe.callNotice()?.visible}`);

    /* ★ 一键重连：真的重新取麦 + 换到已协商通道 + 不碰视频轨 */
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));
    await window.__probe.startCall(true);            /* 视频通话：用来验「重连不误碰摄像头」 */
    await new Promise((r) => setTimeout(r, 250));

    const micGmBefore = (window.__gmCalls || []).length;
    const micVideoBefore = (window.__probe.session()?.localStream.getVideoTracks() || [])
      .filter((t) => t.readyState !== "ended").length;
    const micSenderBefore = window.__probe.negotiatedAudioSender()?.trackId || null;

    window.__probe.killLocalAudioTrack("ended");
    await new Promise((r) => setTimeout(r, 120));
    const micClicked = window.__probe.clickCallNoticeAction();
    check("提示条上的动作按钮可点（前置条件）", micClicked === true);
    await new Promise((r) => setTimeout(r, 200));

    /* ⚠️ 基线取在**通话建立之后**：取在前面的话，通话自己那次取流
       也会被算进增量，「有没有重新取麦」就恒为真（20j 踩过同一个坑）。 */
    const micGmDelta = (window.__gmCalls || []).length - micGmBefore;
    check("重连真的重新取了一路麦克风（不是对死轨空转）", micGmDelta >= 1,
      `本次新增取流 ${micGmDelta} 次（期望 ≥1）`);
    /* 只请求 audio —— 不能顺手把摄像头也重取一遍（用户正开着摄像头，
       重取会打断画面；而这件事跟麦克风无关）。 */
    const micLastGm = (window.__gmCalls || [])[Math.max(0, (window.__gmCalls || []).length - 1)];
    check("重连只请求麦克风，没有连摄像头一起重取（不干扰正在用的画面）",
      !!micLastGm && micLastGm.video === false,
      micLastGm ? `video=${micLastGm.video}` : "没有取流记录");
    /* ⚠️ 还**不能带 deviceId** —— 被夺走的那台设备此刻正被别的应用占着，
       指定它必然取失败，重连等于白做（用户点了按钮什么也没发生）。
       「有没有取流」这条查不出这个错：带 deviceId 照样会有一次取流调用。 */
    check("重连**不带 deviceId**（被占用的那台取不到，必须让浏览器重选）",
      !!micLastGm && !micLastGm.deviceId,
      micLastGm ? `deviceId=${micLastGm.deviceId}` : "没有取流记录");

    const micSenderAfter = window.__probe.negotiatedAudioSender();
    const audioSenderAfterRecover = micSenderAfter?.trackId || null;
    check("新的麦克风换到了**已协商**的 audio 通道上",
      !!audioSenderAfterRecover,
      JSON.stringify(micSenderAfter));
    check("换上去的是**新**轨（sender 上的轨身份确实变了，不是原地不动）",
      !!audioSenderAfterRecover && audioSenderAfterRecover !== micSenderBefore,
      `重连前轨 id=${micSenderBefore}，重连后=${audioSenderAfterRecover}（相同＝压根没换）`);
    /* ⚠️ 轨身份变了还不够 —— 要确认换上的是**音频**轨。
       错把麦克风换到 video 通道上时，轨身份同样变了，但声音永远回不来。 */
    check("换上去的确实是**音频**轨（不是错换到视频通道上）",
      micSenderAfter?.trackKind === "audio",
      `trackKind=${micSenderAfter?.trackKind}`);
    /* ⚠️ 新轨必须也挂上监听 —— 不挂的话它**再**被夺走时整条提示链就断了，
       用户第二次遇到这个问题时什么提示都收不到（静默复发）。 */
    check("重连出来的新轨也挂了「被夺走」监听（第二次被夺走仍会提示）",
      !!audioSenderAfterRecover && window.__probe.trackWatchers(audioSenderAfterRecover)?.onended === true
      && window.__probe.trackWatchers(audioSenderAfterRecover)?.onmute === true,
      JSON.stringify(audioSenderAfterRecover ? window.__probe.trackWatchers(audioSenderAfterRecover) : null));

    const micVideoAfter = (window.__probe.session()?.localStream.getVideoTracks() || [])
      .filter((t) => t.readyState !== "ended").length;
    check("重连麦克风没有动视频轨（摄像头仍活着）",
      micVideoAfter >= micVideoBefore && micVideoAfter > 0,
      `重连前 ${micVideoBefore} 条，重连后 ${micVideoAfter} 条`);

    check("重连成功后提示条收起（问题解决了就别再挂着）",
      window.__probe.callNotice()?.visible === false,
      `visible=${window.__probe.callNotice()?.visible}`);
    check("重连后静音按钮恢复正常（不再显示「失灵」）",
      window.__probe.muteButton()?.unusable === false,
      JSON.stringify(window.__probe.muteButton()));

    /* ★ 连点两次提示条按钮不能重复取设备（与摄像头按钮同一个坑） */
    window.__probe.killLocalAudioTrack("ended");
    await new Promise((r) => setTimeout(r, 120));
    const micGmBeforeDouble = (window.__gmCalls || []).length;
    window.__probe.clickCallNoticeAction();
    window.__probe.clickCallNoticeAction();
    await new Promise((r) => setTimeout(r, 220));
    const micGmDouble = (window.__gmCalls || []).length - micGmBeforeDouble;
    /* ⚠️ 判据必须**双向**。
       原来写的是 `<= 1`，只挡住「重复取两路」；但「在途锁没有释放」
       这个缺陷的后果恰恰是**一次都不取**（第二次点按钮时
       `if (session.audioRecovering) return ...` 直接把上一轮那个
       早已 resolve 的 Promise 还回去，重连根本不执行）——
       `<= 1` 对它完全无感，缺陷注进去一条红行都不出。
       （PITFALLS E：判据要正负双向，只写一半等于没写。）
       恰好 1 次同时表达两件事：
         >1 → 锁没挡住并发；=0 → 上一轮的锁没释放，这一轮压根没跑。 */
    check("连点两次「重新连接麦克风」不会重复取两路设备，且这一轮确实取到了（在途锁既生效、也会释放）",
      micGmDouble === 1,
      `连点两次共取流 ${micGmDouble} 次（期望恰好 1：>1 是没挡住并发，=0 是上一轮的锁没释放）`);

    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 120));
    check("麦克风场景结束后提示条不残留（下次通话不会带着旧提示进来）",
      window.__probe.callNotice()?.visible === false,
      `visible=${window.__probe.callNotice()?.visible}`);

    /* ★ 提示条**还挂着的时候**挂断 —— 这才是「挂断要复位」的真实场景。
       上面那条验不出来：那时提示条已经被「重连成功」收掉了，
       `teardownCall` 里删不删 hideCallNotice 结果都一样。
       必须先弄坏麦克风让提示条出来，**不等它消失**直接挂断。 */
    await window.__probe.startCall(false);
    await new Promise((r) => setTimeout(r, 250));
    window.__probe.killLocalAudioTrack("ended");
    await new Promise((r) => setTimeout(r, 120));
    const noticeBeforeHangup = window.__probe.callNotice()?.visible === true;
    window.__probe.endCall();                        /* 提示条此刻仍在屏幕上 */
    await new Promise((r) => setTimeout(r, 120));
    check("提示条还挂着时挂断 → 也要复位（否则下一通电话带着旧提示进来）",
      noticeBeforeHangup && window.__probe.callNotice()?.visible === false,
      `挂断前 visible=${noticeBeforeHangup}，挂断后 visible=${window.__probe.callNotice()?.visible}`);

    /* ── 接听提速：来电时就预取媒体（2026-09-21 的 2-3 秒优化） ──
       改动的价值全在「把 getUserMedia 的等待藏进响铃窗口」，
       而它的风险全在**流泄漏**（没接电话却一直开着麦克风）。
       两件事都必须有断言，否则改错了没人知道：
         · 漏了预取 → 白改一场，速度没变；
         · 漏了释放 → 用户看到麦克风灯亮着，比慢更严重。 */
    console.log("\n21b. 来电预取（接听提速 + 不泄漏设备）");
    /* 数一数真开了几次设备 —— 接听必须**复用**预取的，
       再调一次 getUserMedia 就等于没提速（还要多占一份设备）。 */
    const gmReal = window.navigator.mediaDevices.getUserMedia;
    let gmCount = 0;
    window.navigator.mediaDevices.getUserMedia = (c) => { gmCount += 1; return gmReal(c); };

    gmCount = 0;
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const pf1 = window.__probe.prefetch();
    check("来电响铃时就把媒体探好（等用户点接听才开始就白等了）", !!pf1.stream && gmCount === 1,
      `stream=${!!pf1.stream} getUserMedia 调用 ${gmCount} 次`);

    /* 接听：这里**不应该**再开一次设备 —— 直接复用上面那一路。 */
    gmCount = 0;
    await window.__probe.accept();
    await new Promise((r) => setTimeout(r, 150));
    const reused = gmCount === 0 && window.__probe.session();
    check("接听复用预取的流（不再开一次设备，这才是提速的来源）", reused,
      `接听时又开了 ${gmCount} 次 getUserMedia`);
    check("接听后预取槽位已交出去（不再持有第二份设备）", !window.__probe.prefetch().stream,
      `仍持有: ${!!window.__probe.prefetch().stream}`);
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 60));

    /* 拒接：设备必须当场放掉。这条是这次改动最容易漏的路径 ——
       拒接时压根没有 callSession，所有依赖 callSession 的回收都跑不到。 */
    gmCount = 0;
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const beforeDecline = !!window.__probe.prefetch().stream;
    window.__probe.decline();
    await new Promise((r) => setTimeout(r, 60));
    check("拒接后放掉预取的设备（否则麦克风一直亮着）", beforeDecline && !window.__probe.prefetch().stream,
      `拒接前 ${beforeDecline}，拒接后 ${!!window.__probe.prefetch().stream}`);

    /* 对方取消：同一类漏点，走的是另一条分支（onCallEnd 的 incomingOffer 那支）。 */
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const beforeCancel = !!window.__probe.prefetch().stream;
    relay._emit("callEnd", { from: "srv-bob", payload: { reason: "cancelled" } });
    await new Promise((r) => setTimeout(r, 60));
    check("对方取消后放掉预取的设备", beforeCancel && !window.__probe.prefetch().stream,
      `取消前 ${beforeCancel}，取消后 ${!!window.__probe.prefetch().stream}`);

    /* 预取失败必须**静默** —— 浏览器普遍要求用户手势才能开麦，
       自动预取被拒是家常便饭，绝不能因此弹一句「无法访问麦克风」
       （用户还什么都没点，看到这句只会莫名其妙）。 */
    const gmSaved = window.navigator.mediaDevices.getUserMedia;
    window.navigator.mediaDevices.getUserMedia = async () => { throw new Error("NotAllowedError"); };
    /* 「静默」的判据必须是**真的没弹提示**，不能只看预取槽位空着 ——
       槽位空着既可能是「失败得干净」，也可能是「失败了但弹了句提示」。
       这里把提示文字清成哨兵值，事后看它有没有被写脏。 */
    setToast("PF-SENTINEL");
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const failedSoft = !window.__probe.prefetch().stream && toastText() === "PF-SENTINEL";
    check("预取被拒时静默（不弹「无法访问麦克风」骚扰用户）", failedSoft,
      `预取槽位=${!!window.__probe.prefetch().stream}，提示=${JSON.stringify(toastText())}`);
    window.__probe.decline();
    await new Promise((r) => setTimeout(r, 60));
    window.navigator.mediaDevices.getUserMedia = gmSaved;

    /* ⚠️ 授权时机：**只在已授权时预取**。
       未授权就 getUserMedia，会在「还在响铃、用户还没决定接不接」的时候
       弹出「是否允许使用麦克风」—— 时机完全不对（用户会觉得被冒犯，
       而且不少人会顺手点拒绝，反倒把正常接听也堵死）。
       这条断言判的就是「有没有在不该问的时候去问设备」。 */
    window.__probe.setPerm("prompt");
    /* ⚠️ 计数是**全局累计**的（前面几节已经开过多次设备），
       所以判据必须取「本段前后之差」，不能拿累计值直接比 —— 否则会
       看着像产品多开了 8 次设备，实际是计数器压根没清零。 */
    const gmBase = window.__probe.gmCount();
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 100));
    const gmDelta = window.__probe.gmCount() - gmBase;
    const noNag = gmDelta === 0 && !window.__probe.prefetch().stream;
    check("未授权时不预取（不在响铃期间弹权限框打扰用户）", noNag,
      `本段新增 getUserMedia 调用 ${gmDelta} 次，槽位=${!!window.__probe.prefetch().stream}`);

    /* 但**接听时必须还能取到** —— 预取被跳过不能把正常接听也一起废掉。
       这条路走的是「现取」，用户已经点过接听，此刻的授权请求时机是对的。 */
    const gmBeforeAccept = window.__probe.gmCount();
    await window.__probe.accept();
    await new Promise((r) => setTimeout(r, 150));
    const acceptStillWorks = !!window.__probe.session() && window.__probe.gmCount() > gmBeforeAccept;
    check("未授权时接听照常能取到流（只是退化成现取，不影响可用性）", acceptStillWorks,
      `会话=${!!window.__probe.session()}，接听时 getUserMedia 调用 ${window.__probe.gmCount() - gmBeforeAccept} 次`);
    window.__probe.endCall();
    await new Promise((r) => setTimeout(r, 60));
    window.__probe.setPerm("granted");

    /* ⚠️ Safari / Firefox / 微信内置浏览器（WKWebView）：按 name 查媒体权限会**抛错**。
       如果只按「permissions 说了 granted 才预取」来判断，这些浏览器上预取
       永远不启动 —— **提速优化在 iOS/微信里等于白改**（而这两处恰恰最需要它）。
       兜底依据：本会话里成功开过设备就说明授权已通过（不弹框，安全）。
       上面那轮接听已经真开过设备了，所以这时候应该敢预取。 */
    window.__probe.setPermThrows(true);
    const gmBase2 = window.__probe.gmCount();
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 100));
    const safariPrefetch = window.__probe.gmCount() - gmBase2 === 1
      && !!window.__probe.prefetch().stream;
    check("权限 API 不可用但已授权过时仍预取（否则 iOS/微信上提速完全失效）", safariPrefetch,
      `新增调用 ${window.__probe.gmCount() - gmBase2} 次，槽位=${!!window.__probe.prefetch().stream}`);
    window.__probe.decline();
    await new Promise((r) => setTimeout(r, 60));
    window.__probe.setPermThrows(false);

    /* ⚠️ 并发泄漏：同类型来电连着来两次，而第一次的预取**还没返回**。
       这是预取最容易泄漏的一条时序，默认桩件（立即 resolve）永远碰不到：
         1. 来电 A 开始预取，此时设备在「慢慢唤醒」（挂起）
         2. 用户秒拒 A —— 清空槽位，但 A 那一枪已经开出，还在路上
         3. 来电 B 紧接着来，又设 prefetchedFor="audio"
         4. **A 的流这时才回来** —— 若判据只看 prefetchedFor，
            它会看到 "audio"（B 设的）而**误判成有效**，把 A 存进槽位
         5. B 的流到达后覆盖 A → **A 再也没人 stop，麦克风一直亮**
       判据：所有开出来的流最终都必须被 stop，不能有活着的。 */
    const liveBefore = window.__probe.liveStreams();
    const totalBefore = window.__probe.totalStreams();
    window.__probe.openGate();                    // 之后所有取流都挂起，由我们放行
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const gateA = window.__probe.gateSize();
    window.__probe.decline();                     // 拒接 A —— 但 A 的流还在路上
    await new Promise((r) => setTimeout(r, 60));
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const gateB = window.__probe.gateSize();
    /* 先放行 A（旧的那一枪），再放行 B —— 顺序刻意反过来制造「陈旧结果晚到」 */
    window.__probe.releaseGate(0);
    await new Promise((r) => setTimeout(r, 60));
    window.__probe.releaseGate(0);
    await new Promise((r) => setTimeout(r, 80));
    const liveAfter = window.__probe.liveStreams();
    /* 此刻 B 的来电还挂着（没拒也没接），所以**允许恰好一路**活着 ——
       那是 B 自己的预取。多出来的就是泄漏。 */
    const leaked = liveAfter - liveBefore;
    check("同类型来电连着来两次时，前一次的预取流不漏（麦克风不会一直亮）", leaked <= 1,
      `两次预取共 ${window.__probe.totalStreams() - totalBefore} 路流，`
      + `当前活着 ${liveAfter} 路（期望 ≤ 1：B 自己那一份）；挂起队列 A=${gateA} B=${gateB}`);
    window.__probe.decline();
    await new Promise((r) => setTimeout(r, 60));
    window.__probe.releaseGate(0);
    await new Promise((r) => setTimeout(r, 80));
    window.__probe.closeGate();

    /* ⚠️ 又一条漏点，和「对方取消来电」属于同一类，只是**收场信号不同**：
       对方在我们接听前**掉线**（iOS 切后台、地铁里丢了信号、直接杀掉应用）——
       这种收场下主叫**发不出 call-end**，我们收到的是 presence(offline)。
       实测这条路径清了 incomingOffer、关了来电界面、停了铃声，
       唯独漏了放掉预取的设备。
       判据同上：不允许有任何一路流活下来。 */
    window.__probe.setPerm("granted");
    relay._emit("presence", "srv-bob", true, "online");
    await new Promise((r) => setTimeout(r, 40));
    const liveBeforeOffline = window.__probe.liveStreams();
    relay._emit("callOffer", { from: "srv-bob", payload: { video: false } });
    await new Promise((r) => setTimeout(r, 80));
    const prefetchedBeforeOffline = !!window.__probe.prefetch().stream;
    relay._emit("presence", "srv-bob", false);
    await new Promise((r) => setTimeout(r, 80));
    const liveAfterOffline = window.__probe.liveStreams();
    check("对方在接听前掉线时，预取的设备也要放掉（麦克风不会一直亮）",
      prefetchedBeforeOffline && liveAfterOffline <= liveBeforeOffline,
      `预取到了=${prefetchedBeforeOffline}，掉线后仍有 ${liveAfterOffline} 路流活着`
      + `（期望回到 ${liveBeforeOffline} 路以内）`);

    /* 收文件这条线 verify-file-transfer.js 只静态断言了「relay 会把 file 派发出去」，
       从来没人真的 emit 过一次 —— 和 playMessageSound 是同一类缺口：
       函数本身验得再细，接线断了照样全绿。 */
    console.log("\n22. 收到文件（onFile：元信息 + 分片 → 落进会话）");
    const fileMeta = {
      id: "f-1", n: 2, name: "预算.txt", size: 10,
      type: "file", rawType: "text/plain", iv: b64("123456789012"),
    };
    const wrap = (k, extra) => ({
      from: "srv-bob",
      payload: { k, iv: b64("123456789012"), spk: b64("stub-public-key"), ...extra },
    });
    setToast("S");
    relay._emit("file", wrap("meta", { ct: b64(JSON.stringify(fileMeta)) }));
    await new Promise((r) => setTimeout(r, 200));
    const halfWay = !listText().includes("预算.txt");
    /* 只收到元信息就渲染，会先冒出一个「点不开的空文件」，再变成真的 */
    check("只收到元信息时还不显示文件（分片没到齐）", halfWay,
      halfWay ? "" : "分片还没到就渲染出来了");
    relay._emit("file", wrap("chunk", { id: "f-1", i: 0, ct: b64("hello") }));
    await new Promise((r) => setTimeout(r, 300));
    /* 空转守卫：分片没到齐就拼，后果**不是**「先显示个残缺文件」，
       而是 chunks 里还空着一片 → 解密直接失败 → 文件永久丢失。
       所以守卫不能只查「文件没显示」（那样缺陷注入后照样成立，
       表现为断言形同虚设），必须连「有没有报解密失败」一起钉住。 */
    const notYet = !listText().includes("预算.txt") && !toastText().includes("解密失败");
    check("分片没到齐时先不动作（不落文件、也不报解密失败）", notYet,
      notYet ? "" : `已经提前拼了，提示条是「${toastText()}」`);
    relay._emit("file", wrap("chunk", { id: "f-1", i: 1, ct: b64("world") }));
    await new Promise((r) => setTimeout(r, 400));
    const landed = listText().includes("预算.txt");
    check("分片到齐后文件落进会话", landed, landed ? "" : `实际「${listText().slice(-60)}」`);
    const announced = toastText().includes("预算.txt");
    check("收到文件时提示一声", announced, announced ? "" : `实际「${toastText()}」`);
    /* 孤儿分片（没有元信息）不该崩、也不该凭空造出文件 */
    setToast("S");
    relay._emit("file", wrap("chunk", { id: "不存在的传输", i: 0, ct: b64("x") }));
    await new Promise((r) => setTimeout(r, 200));
    const orphan = toastText() === "S";
    check("没有元信息的孤儿分片被丢弃（不报错、不造文件）", orphan,
      orphan ? "" : `实际「${toastText()}」`);
  }

  console.log("\n23. 运行时错误");
  const realErrors = jsErrors.filter((e) => !/Not implemented|Could not parse CSS|Not implemented: HTMLFormElement/i.test(e));
  check("无脚本运行时错误", realErrors.length === 0, realErrors.slice(0, 2).join(" | ") || "无");

  console.log(`\n═══ 事件 → 界面 验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  window.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e);
  process.exit(1);
});

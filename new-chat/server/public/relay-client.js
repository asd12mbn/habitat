/**
 * 栖息地 · 中继客户端 SDK
 *
 * 地址解析优先级（自动适配本地 / 内网 / 线上域名，无需改代码）：
 *   1. 显式传入 wsUrl
 *   2. URL 查询参数 ?server=wss://your-host/relay
 *   3. localStorage 中的 habitat_ws_url —— 仅在「与当前页面同源」时采用
 *   4. 当前页面的协议与主机自动推导（https → wss，http → ws）
 *
 * 为什么第 3 步要加同源校验：
 *   服务端按请求 Host 推导 wsUrl，客户端又把它存进 localStorage。
 *   一旦换网络环境（例如从 localhost 换成局域网 IP 192.168.x.x 访问），
 *   旧值会被永久沿用 —— 局域网里的另一台机器会去连一个对它毫无意义的
 *   地址（如 ws://localhost:3000），连接失败后表现为「始终显示离线」。
 *   所以缓存地址只在它与当前页面同源时才可信。
 *
 * 用法示例:
 *   const relay = new RelayClient();
 *   relay.onMessage((msg) => console.log("收到:", msg));
 *   relay.onPresence((uid, online) => console.log(uid, online ? "上线" : "下线"));
 *   await relay.connect(token);
 *   relay.sendMessage("recipient-id", { ct, iv });
 */

/** 判断某个 ws 地址是否与当前页面同源（同主机 + 同端口） */
function isSameOriginWs(wsUrl) {
  if (typeof location === "undefined" || !location.host) return false;
  try {
    const u = new URL(wsUrl);
    const pageIsSecure = location.protocol === "https:";
    const urlIsSecure = u.protocol === "wss:";
    if (pageIsSecure !== urlIsSecure) return false;
    // URL 的 host 已含端口；页面 host 亦然。默认端口需归一化后再比。
    const norm = (h, secure) => h.replace(secure ? ":443" : ":80", "");
    if (norm(u.host, urlIsSecure) !== norm(location.host, pageIsSecure)) return false;
    return true;
  } catch {
    return false;
  }
}

/** 按当前页面推导 WebSocket 地址，实现同源自动发现 */
function resolveWsUrl(explicit) {
  if (explicit) return explicit;

  try {
    const fromQuery = new URLSearchParams(location.search).get("server");
    if (fromQuery) {
      localStorage.setItem("habitat_ws_url", fromQuery);
      return fromQuery;
    }
  } catch { /* 非浏览器环境忽略 */ }

  try {
    const saved = localStorage.getItem("habitat_ws_url");
    /* 只有与当前页面同源时才复用缓存。否则说明网络环境变了，
       继续用旧地址会连到一台不可达的机器上（表现为「一直离线」）。 */
    if (saved && isSameOriginWs(saved)) return saved;
    if (saved) localStorage.removeItem("habitat_ws_url");
  } catch { /* 隐私模式下 localStorage 可能不可用 */ }

  // 同源推导：与页面同域，天然复用同一个反向代理与证书
  if (typeof location !== "undefined" && location.host) {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/relay`;
  }
  /* 非浏览器环境（如单元测试）的兜底。不要再写死 3000，
     本项目统一 3101，写错端口会让人以为服务没起来。 */
  return "ws://localhost:3101/relay";
}


class RelayClient {
  constructor(wsUrl) {
    this.wsUrl = resolveWsUrl(wsUrl);
    this.ws = null;
    this.token = null;
    this.user = null;
    this.iceServers = null;      // 由 hello 下发，前端据此建立 WebRTC 通话
    this.reconnectTimer = null;
    this.reconnectDelay = 1500;
    this.maxReconnectDelay = 30000;
    this.pingInterval = null;
    /* 最近一次收到 pong 的时刻。用它判断连接是不是「半死」——
       见 _startPing 里的说明。 */
    this.lastPongAt = 0;
    this.pongTimeout = 60000;
    this.manuallyClosed = false;
    this.lastError = null;
    this._connecting = false;

    this._handlers = {
      open: [], close: [], hello: [], message: [], presence: [], typing: [],
      keyExchange: [], callOffer: [], callAnswer: [], callIce: [], callEnd: [],
      ack: [], error: [], offlineDelivered: [], recall: [], file: [], status: [], read: [],
      /* 「已断线、正在自动重试」。没有它，界面只能把断线显示成红色「离线」，
         用户会以为彻底断了而反复刷新 —— 而刷新恰好会打断指数退避。 */
      reconnecting: [],
      /* 端到端送达确认（对端解出消息后回执）与服务端推来的好友关系变更。
         ⚠️ 这两个名字必须出现在这里：on() 对未登记的事件名是**静默丢弃**的，
         漏登记的表现就是「回调注册了、永远不触发、也没有任何报错」。 */
      delivered: [], friendUpdate: [],
      /* 好友**资料**变更（目前只有头像）。
         和 friendUpdate 的区别：friendUpdate 是「关系变了」（加没加上好友），
         profileUpdate 是「关系没变，但对方的资料改了」。
         头像必须即时更新，否则对方要手动刷新页面才看得到新头像。 */
      profileUpdate: [],
    };
  }

  /* ---- 事件订阅 ---- */

  on(event, fn) {
    /* ⚠️ 未登记的事件名**当场报错**，而不是静默丢弃。
       这个坑真踩过：加了 delivered / friendUpdate 两个事件，
       两处都忘了在 _handlers 里登记，于是两个功能一起静默失效 ——
       没有报错、没有异常，只是「什么都不发生」，极难定位。
       宁可吵一声，也不要让人对着一个永远不触发的回调发呆。 */
    if (!this._handlers[event]) {
      console.error(
        `[relay] on("${event}") 无效：这个事件名没有登记在 _handlers 里，回调永远不会触发。` +
        `请先在构造函数中加上 ${event}: []`
      );
      return this;
    }
    this._handlers[event].push(fn);
    return this;
  }

  _emit(event, ...args) {
    for (const fn of this._handlers[event] || []) {
      try {
        const result = fn(...args);
        /* 处理器可以是 async：同步 throw 被上面的 catch 接住，
           但**异步阶段**的拒绝会变成未处理的 rejection ——
           Node 下直接把进程打死，浏览器里也是一条没人看见的红字。
           必须把返回的 promise 也挂上兜底，并保持与同步异常同样的可见性。 */
        if (result && typeof result.catch === "function") {
          result.catch((error) => console.warn("[relay] 回调异常", error));
        }
      } catch (error) {
        console.warn("[relay] 回调异常", error);
      }
    }
  }

  onMessage(fn) { return this.on("message", fn); }
  onPresence(fn) { return this.on("presence", fn); }
  onTyping(fn) { return this.on("typing", fn); }
  /** 端到端送达确认：对端解出消息后回执，收到才把「已发送」改成「已送达」 */
  onDelivered(fn) { return this.on("delivered", fn); }
  /** 服务端推送的好友关系变更（对方接受了请求 / 新好友上线等） */
  onFriendUpdate(fn) { return this.on("friendUpdate", fn); }
  /** 好友改了资料（头像）：服务端**只广播给该用户的好友**，收到即可就地重绘 */
  onProfileUpdate(fn) { return this.on("profileUpdate", fn); }
  onKeyExchange(fn) { return this.on("keyExchange", fn); }
  onCallOffer(fn) { return this.on("callOffer", fn); }
  onCallAnswer(fn) { return this.on("callAnswer", fn); }
  onCallIce(fn) { return this.on("callIce", fn); }
  onCallEnd(fn) { return this.on("callEnd", fn); }
  onAck(fn) { return this.on("ack", fn); }
  onError(fn) { return this.on("error", fn); }
  onHello(fn) { return this.on("hello", fn); }
  onClose(fn) { return this.on("close", fn); }
  onOpen(fn) { return this.on("open", fn); }
  onOfflineDelivered(fn) { return this.on("offlineDelivered", fn); }
  onRecall(fn) { return this.on("recall", fn); }
  onFile(fn) { return this.on("file", fn); }
  onStatus(fn) { return this.on("status", fn); }
  onRead(fn) { return this.on("read", fn); }
  onReconnecting(fn) { return this.on("reconnecting", fn); }

  /* ---- 连接 ---- */

  /**
   * 换取一次性 WS 票据。
   *
   * 服务端既支持「长期 token」也支持「一次性票据」，但票据才是正确姿势：
   *   · 长期 token 会出现在 URL、浏览器历史、反向代理日志里，泄露即为长期风险；
   *   · 票据 60 秒过期且**用一次即作废**（服务端 consumeTicket 里 delete）。
   *
   * 失败的几种情况都必须退回 token，绝不能因为取票失败就干脆不连：
   * 没有 /api/ws-ticket 端点（老服务端）、网络抖动、离线状态。
   * 退回 token 的代价只是安全性略降，而不连的代价是「首次进入一直显示未连接」。
   */
  async _fetchCredential(token) {
    try {
      const res = await fetch("/api/ws-ticket", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.ticket === "string" && data.ticket) {
          return { key: "ticket", value: data.ticket };
        }
      }
    } catch { /* 端点不存在 / 网络不可达 → 退回 token */ }
    return { key: "token", value: token };
  }

  /**
   * 建立连接。
   *
   * 注意 token 参数只作为「凭据来源」保存，真正的连接凭据每次都会重新换取。
   * 这一点对**重连**至关重要：票据是一次性的，把上次那张票存下来重用，
   * 第二次连接必定 4001 被拒 —— 症状正是「首次能连、刷新后就连不上」。
   */
  connect(token) {
    /* 与 isConnected() 同理，这里也避免依赖全局 WebSocket.OPEN */
    if (this.ws && this.ws.readyState === 1) return Promise.resolve();

    this.token = token;
    this.manuallyClosed = false;
    this._connecting = true;

    return this._fetchCredential(token).then((cred) => new Promise((resolve, reject) => {
      const url = `${this.wsUrl}?${cred.key}=${encodeURIComponent(cred.value)}`;
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this._connecting = false;
        reject(new Error("连接超时，请检查服务器地址与网络"));
      }, 12000);

      try {
        this.ws = new WebSocket(url);
      } catch (error) {
        clearTimeout(timer);
        settled = true;
        this._connecting = false;
        reject(new Error(`无法建立连接：${error.message}`));
        return;
      }

      this.ws.onopen = () => {
        this._connecting = false;
        this.reconnectDelay = 1500; // 连接成功后重置退避
        this._startPing();
        this._emit("open");
      };

      this.ws.onmessage = (event) => {
        let envelope;
        try { envelope = JSON.parse(event.data); } catch { return; }

        if (envelope.type === "hello" && !settled) {
          settled = true;
          clearTimeout(timer);
          this.user = envelope.user;
          this.iceServers = envelope.iceServers || null;
          this._dispatch(envelope);
          resolve();
          return;
        }

        if (envelope.type === "error") this.lastError = envelope;
        this._dispatch(envelope);
      };

      this.ws.onerror = () => {
        this._emit("error", { code: "CONNECT_FAILED", message: "无法连接到中继服务" });
      };

      this.ws.onclose = ({ code, reason }) => {
        this._stopPing();
        this._connecting = false;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          // 4001 = 身份验证失败，重连也不会成功，直接告知调用方
          reject(new Error(code === 4001 ? "身份验证失败，请重新登录" : `连接被关闭（${code}）`));
          return;
        }
        this._emit("close", { code, reason });
        if (!this.manuallyClosed && code !== 1000 && code !== 4001) this._scheduleReconnect();
      };
    }));
  }

  /** 换票据 / 握手进行中（给指示灯的「连接中…」中间态用） */
  isConnecting() {
    return this._connecting || (!!this.ws && this.ws.readyState === 0 && !this.manuallyClosed);
  }

  disconnect() {
    this.manuallyClosed = true;
    this._connecting = false;
    this._clearReconnect();
    this._stopPing();
    /* 3 = CLOSED，同样用字面量避免依赖全局构造器 */
    if (this.ws && this.ws.readyState !== 3) {
      try { this.ws.close(1000, "客户端主动断开"); } catch { /* ignore */ }
    }
    this.ws = null;
    this.user = null;
  }

  isConnected() {
    /* 用字面量 1（OPEN）而不是 WebSocket.OPEN。
       后者依赖「全局 WebSocket 构造器」，一旦它被替换或尚未就绪
       （测试环境、被 polyfill 覆盖、某些内嵌 WebView），
       WebSocket.OPEN 会是 undefined，于是 `1 === undefined` 恒为 false——
       isConnected() 永远返回 false，消息一条也发不出去，
       但界面上好友依旧显示在线，正是「看得到在线却聊不了」。
       服务端一直用的是字面量 1，这里对齐。 */
    return this.ws?.readyState === 1;
  }

  /* ---- 发送 ---- */

  /**
   * @param {string} [id] 发送端本地为这条消息生成的 id。
   *   带上它，服务端就会沿用这个 id 而不是另生成一个 —— 这样同一条消息
   *   在两端是同一个 id，「已读回执」回来时才对得上号。
   */
  sendMessage(to, payload, id) { return this._send({ type: "message", to, payload, id }); }

  /** 通用信令：call-offer / call-answer / call-ice / call-end / key-exchange */
  sendSignal(type, to, payload) { return this._send({ type, to, payload }); }

  sendTyping(to) { return this._send({ type: "typing", to }); }

  /**
   * 端到端送达确认：**真的解出消息之后**再回给发送方。
   *
   * 与 read 的区别：read 是「我打开会话看到了」，delivered 是「我这条消息确实收到了」。
   * 前者依赖用户操作，后者在收到的那一刻就回，因此可以用来判断「对方到底收没收到」。
   */
  sendDelivered(to, ids) { return this._send({ type: "delivered", to, payload: { ids } }); }

  sendKeyExchange(to, payload) { return this._send({ type: "key-exchange", to, payload }); }

  /**
   * 发送一个文件分片。
   *
   * 走独立的 `file` 类型而不是普通 message，原因有两个：
   *   · 普通消息有 200ms 最小间隔，分片密集发送必然被 RATE_LIMITED 丢弃；
   *   · 普通消息会进离线队列，一个文件几十上百个分片会把
   *     「每用户 100 条」的上限挤爆，把真正的聊天消息顶掉。
   */
  sendFileChunk(to, payload) { return this._send({ type: "file", to, payload }); }

  /**
   * 上报自己的在线状态（online / away / invisible）。
   * 不带 to —— 服务端会广播给所有其他人，这是它与 sendSignal 的关键区别。
   */
  sendStatus(status) { return this._send({ type: "status", status }); }

  _send(data) {
    if (!this.isConnected()) {
      this._emit("error", { code: "NOT_CONNECTED", message: "未连接到中继服务" });
      return false;
    }
    try {
      this.ws.send(JSON.stringify(data));
      return true;
    } catch (error) {
      this._emit("error", { code: "SEND_FAILED", message: `发送失败：${error.message}` });
      return false;
    }
  }

  /* ---- 内部分发 ---- */

  _dispatch(envelope) {
    switch (envelope.type) {
      case "hello": this._emit("hello", envelope); break;
      case "message": this._emit("message", envelope); break;
      /* presence 带上了自选状态：只有 online 布尔的话，对端算不出
         「在线 / 离开 / 隐身」的区别，切换状态就不会实时反映。 */
      case "presence": this._emit("presence", envelope.userId, envelope.online, envelope.status); break;
      case "status": this._emit("status", envelope.userId, envelope.status); break;
      case "typing": this._emit("typing", envelope.from); break;
      case "key-exchange": this._emit("keyExchange", envelope); break;
      case "ack": this._emit("ack", envelope); break;
      case "offline-delivered": this._emit("offlineDelivered", envelope.count || 0); break;
      case "call-offer": this._emit("callOffer", envelope); break;
      case "call-answer": this._emit("callAnswer", envelope); break;
      case "call-ice": this._emit("callIce", envelope); break;
      case "call-end": this._emit("callEnd", envelope); break;
      case "recall": this._emit("recall", envelope); break;
      case "read": this._emit("read", envelope); break;
      /* 端到端送达确认：对端解出消息之后回给我们的回执 */
      case "delivered": this._emit("delivered", envelope); break;
      /* 服务端发起的好友关系变更（对方接受了你的请求等） */
      case "friend-update": this._emit("friendUpdate", envelope); break;
      /* 好友改了头像：服务端已按好友关系过滤，这里只管更新那一格 */
      case "profile-update": this._emit("profileUpdate", envelope); break;
      case "file": this._emit("file", envelope); break;
      case "error": this._emit("error", envelope); break;
      case "pong": this.lastPongAt = Date.now(); break;
      default: break;
    }
  }

  /* ---- 心跳 ---- */

  _startPing() {
    this._stopPing();
    this.lastPongAt = Date.now();
    this.pingInterval = setInterval(() => {
      if (!this.isConnected()) return;
      /* ★ 半死连接检测。
         手机切后台、进隧道、Wi-Fi 换 4G 之后，这条 TCP 常常既收不到 close
         也收不到 error —— readyState 仍是 1，isConnected() 依旧返回 true，
         于是界面一直显示「已连接」，而消息一条都进不来。
         服务端收到 ping 会回 pong（src/relay.js），所以用「多久没收到 pong」
         来判断它是不是真的还活着；超时就主动关掉，让 onclose 走正常重连。 */
      if (Date.now() - this.lastPongAt > this.pongTimeout) {
        console.warn("[relay] 心跳超时，判定连接已死，主动断开以触发重连");
        try { this.ws.close(4000, "心跳超时"); } catch { /* ignore */ }
        return;
      }
      this._send({ type: "ping" });
    }, 25000);
  }

  /**
   * 应用回到前台 / 网络恢复时调用。
   *
   * 手机浏览器会在后台冻结页面，WebSocket 往往已经断了却**不会**触发 onclose
   * （进程被挂起，事件没人处理）。等用户切回来，界面还停在「已连接」，
   * 消息一条也收不到 —— 只能刷新页面。这就是「一端上线后两端都要刷新」的来源。
   *
   * 这里主动检查一次：没连上就立刻重连，并把退避清零，
   * 否则可能要干等最多 30 秒才轮下一次重试。
   */
  resume() {
    if (this.manuallyClosed || !this.token) return;
    if (this._connecting) return;

    if (this.isConnected()) {
      /* 还连着，但可能已经半死：太久没 pong 就当作断了，主动关掉重连；
         否则补打一次 ping，让 lastPongAt 尽快更新。 */
      if (Date.now() - this.lastPongAt > this.pongTimeout) {
        console.warn("[relay] 回到前台：心跳已超时，主动重连");
        try { this.ws.close(4000, "心跳超时"); } catch { /* ignore */ }
      } else {
        this._send({ type: "ping" });
      }
      return;
    }

    /* 退避清零：用户刚回到前台，应该立刻连上，而不是等上一轮退避走完。 */
    this._clearReconnect();
    this.connect(this.token).catch(() => this._scheduleReconnect());
  }

  _stopPing() {
    if (this.pingInterval) { clearInterval(this.pingInterval); this.pingInterval = null; }
  }

  /* ---- 重连（指数退避） ---- */

  /**
   * 断线后自动重连。
   *
   * this.token 存的是**长期 token**（凭据来源），不是上次用的那张票据。
   * connect() 内部会重新调 _fetchCredential 换一张新鲜的票 ——
   * 票据一次性，复用旧票必然被 4001 拒掉，那就会表现为
   * 「能连上一次，之后再也连不上，只能刷新页面」。
   */
  _scheduleReconnect() {
    if (this.reconnectTimer || this.manuallyClosed) return;
    /* 只有真的安排了重试才发这个事件。主动登出（manuallyClosed）不会走到这里，
       所以不会出现「用户刚登出、界面却说正在重连」的假象。 */
    this._emit("reconnecting", this.reconnectDelay);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(this.token).then(() => {
        this.reconnectDelay = 1500; // 成功后重置，下次断线重新从 1.5s 起退避
      }).catch(() => {
        this.reconnectDelay = Math.min(this.reconnectDelay * 1.6, this.maxReconnectDelay);
        this._scheduleReconnect();
      });
    }, this.reconnectDelay);
  }

  _clearReconnect() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.reconnectDelay = 1500;
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { RelayClient, resolveWsUrl };
}

/**
 * 栖息地 · 中继客户端 SDK
 * 
 * 使用示例:
 *   const relay = new RelayClient("ws://192.168.21.1:3000/relay");
 *   relay.onMessage((msg) => console.log("收到:", msg));
 *   relay.onPresence((uid, online) => console.log(uid, online ? "上线" : "下线"));
 *   await relay.connect(token);
 *   relay.sendMessage("recipient-id", { cipherText, iv });
 */

class RelayClient {
  constructor(wsUrl = "ws://192.168.21.1:3000/relay") {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.token = null;
    this.user = null;
    this.reconnectTimer = null;
    this.reconnectDelay = 2000;
    this.maxReconnectDelay = 30000;
    this.pingInterval = null;
    this.messageId = 0;

    // 回调
    this._handlers = {
      message: [],
      presence: [],
      typing: [],
      keyExchange: [],
      error: [],
      hello: [],
      close: [],
      open: [],
    };
  }

  /* ---- 事件订阅 ---- */

  on(event, fn) {
    if (this._handlers[event]) this._handlers[event].push(fn);
    return this;
  }

  _emit(event, ...args) {
    (this._handlers[event] || []).forEach((fn) => { try { fn(...args); } catch (e) { console.warn("[relay] 回调异常", e); } });
  }

  onMessage(fn) { return this.on("message", fn); }
  onPresence(fn) { return this.on("presence", fn); }
  onTyping(fn) { return this.on("typing", fn); }
  onKeyExchange(fn) { return this.on("keyExchange", fn); }
  onCallOffer(fn) { return this.on("callOffer", fn); }
  onCallAnswer(fn) { return this.on("callAnswer", fn); }
  onCallIce(fn) { return this.on("callIce", fn); }
  onCallEnd(fn) { return this.on("callEnd", fn); }
  onError(fn) { return this.on("error", fn); }
  onHello(fn) { return this.on("hello", fn); }
  onClose(fn) { return this.on("close", fn); }
  onOpen(fn) { return this.on("open", fn); }

  /* ---- 连接 ---- */

  connect(token) {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();

    this.token = token;
    return new Promise((resolve, reject) => {
      const url = `${this.wsUrl}?token=${encodeURIComponent(token)}`;
      this.ws = new WebSocket(url);

      this.ws.onopen = () => {
        this._startPing();
        this._emit("open");
      };

      this.ws.onmessage = (event) => {
        let envelope;
        try { envelope = JSON.parse(event.data); } catch { return; }
        this._dispatch(envelope);

        if (envelope.type === "hello" && !this.user) {
          this.user = envelope.user;
          this._emit("hello", envelope);
          resolve();
        }
      };

      this.ws.onerror = () => {
        this._emit("error", { code: "CONNECT_FAILED", message: "无法连接到中继服务" });
      };

      this.ws.onclose = ({ code, reason }) => {
        this._stopPing();
        this._emit("close", { code, reason });
        if (code !== 1000 && code !== 4001) this._scheduleReconnect();
      };

      setTimeout(() => { if (!this.user) reject(new Error("连接超时")); }, 10000);
    });
  }

  disconnect() {
    this._clearReconnect();
    this._stopPing();
    if (this.ws && this.ws.readyState !== WebSocket.CLOSED) {
      this.ws.close(1000, "客户端主动断开");
    }
    this.ws = null;
    this.user = null;
  }

  isConnected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /* ---- 发送 ---- */

  sendMessage(to, payload) {
    return this._send({ type: "message", to, payload });
  }

  /** 通用信令发送：call-offer / call-answer / call-ice / call-end / key-exchange 等 */
  sendSignal(type, to, payload) {
    return this._send({ type, to, payload });
  }

  sendTyping(to) {
    return this._send({ type: "typing", to });
  }

  sendKeyExchange(to, payload) {
    return this._send({ type: "key-exchange", to, payload });
  }

  _send(data) {
    if (!this.isConnected()) {
      this._emit("error", { code: "NOT_CONNECTED", message: "未连接到中继服务" });
      return false;
    }
    this.ws.send(JSON.stringify(data));
    return true;
  }

  /* ---- 内部分发 ---- */

  _dispatch(envelope) {
    switch (envelope.type) {
      case "message":
        this._emit("message", envelope);
        break;
      case "presence":
        this._emit("presence", envelope.userId, envelope.online);
        break;
      case "typing":
        this._emit("typing", envelope.from);
        break;
      case "key-exchange":
        this._emit("keyExchange", envelope);
        break;
      case "ack":
        // 消息已被中继——可用于 UI 已送达状态
        break;
      case "call-offer":
        this._emit("callOffer", envelope);
        break;
      case "call-answer":
        this._emit("callAnswer", envelope);
        break;
      case "call-ice":
        this._emit("callIce", envelope);
        break;
      case "call-end":
        this._emit("callEnd", envelope);
        break;
      case "error":
        this._emit("error", envelope);
        break;
      case "pong":
        break;
    }
  }

  /* ---- 心跳 ---- */

  _startPing() {
    this._stopPing();
    this.pingInterval = setInterval(() => {
      if (this.isConnected()) this.ws.send(JSON.stringify({ type: "ping" }));
    }, 25000);
  }

  _stopPing() {
    if (this.pingInterval) { clearInterval(this.pingInterval); this.pingInterval = null; }
  }

  /* ---- 重连 ---- */

  _scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      console.log("[relay] 尝试重连...");
      this.connect(this.token).catch(() => {
        this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, this.maxReconnectDelay);
        this._scheduleReconnect();
      });
    }, this.reconnectDelay);
  }

  _clearReconnect() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.reconnectDelay = 2000;
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { RelayClient };
}
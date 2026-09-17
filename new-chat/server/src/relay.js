const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const CONFIG = require("./config");
const store = require("./store");

function createRelayServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: CONFIG.WS_PATH });

  const clients = new Map(); // ws -> { userId, lastMessageTime }
  const OFFLINE_QUEUE_LIMIT = 50;                 // 每用户最多暂存条数
  const OFFLINE_QUEUE_TTL_MS = 24 * 60 * 60 * 1000; // 离线信封保留 24 小时
  const offlineQueue = new Map(); // userId -> [{ envelope, ts }]，仅暂存密文信封，服务端不可读

  function safeSend(ws, data) {
    if (ws.readyState === 1) ws.send(JSON.stringify(data));
  }

  function queueOffline(userId, envelope) {
    const list = (offlineQueue.get(userId) || []).filter((item) => Date.now() - item.ts < OFFLINE_QUEUE_TTL_MS);
    list.push({ envelope, ts: Date.now() });
    while (list.length > OFFLINE_QUEUE_LIMIT) list.shift();
    offlineQueue.set(userId, list);
  }

  function flushOffline(userId, ws) {
    const list = offlineQueue.get(userId);
    if (!list || !list.length) return;
    offlineQueue.delete(userId);
    for (const item of list) safeSend(ws, item.envelope);
    safeSend(ws, { type: "error", code: "OFFLINE_DELIVERED", message: `已投递 ${list.length} 条离线消息` });
  }

  wss.on("connection", (ws, req) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const token = url.searchParams.get("token");
    const user = store.authByToken(token);

    if (!user) {
      safeSend(ws, { type: "error", code: "UNAUTHORIZED", message: "身份验证失败，请重新登录" });
      ws.close(4001, "Unauthorized");
      return;
    }

    const userId = user.id;
    clients.set(ws, { userId, lastMessageTime: 0 });
    store.setOnline(userId, ws);
    broadcastPresence(userId, true);

    safeSend(ws, {
      type: "hello",
      user: store.getUser(userId),
      onlineUsers: store.getOnlineUserIds().filter((id) => id !== userId),
    });
    flushOffline(userId, ws);

    ws.on("message", (raw) => {
      try {
        handleClientMessage(ws, userId, raw);
      } catch (error) {
        console.error("[relay] 处理消息异常:", error.message);
        safeSend(ws, { type: "error", code: "INTERNAL", message: "服务器内部错误" });
      }
    });

    ws.on("close", () => {
      clients.delete(ws);
      store.setOffline(userId);
      broadcastPresence(userId, false);
    });

    ws.on("error", () => {
      clients.delete(ws);
      store.setOffline(userId);
      broadcastPresence(userId, false);
    });
  });

  /* ---------- 客户端消息处理 ---------- */

  function handleClientMessage(ws, userId, raw) {
    const client = clients.get(ws);
    if (!client) return;

    let envelope;
    try {
      envelope = JSON.parse(raw.toString());
    } catch {
      safeSend(ws, { type: "error", code: "BAD_JSON", message: "消息格式错误" });
      return;
    }

    // ping 与信令不参与限流，避免影响 ICE 候选交换
    if (envelope.type === "ping") {
      safeSend(ws, { type: "pong", ts: Date.now() });
      return;
    }
    if (envelope.type === "call-ice") {
      if (!envelope.to || !envelope.payload) return;
      relayMessage(userId, envelope.to, { type: "call-ice", from: userId, payload: envelope.payload });
      return;
    }
    // 密钥交换属于基础设施流量，不参与限流，否则握手会被广播突发挤掉
    if (envelope.type === "key-exchange") {
      if (!envelope.to || !envelope.payload) return;
      relayMessage(userId, envelope.to, { type: "key-exchange", from: userId, payload: envelope.payload });
      return;
    }

    const now = Date.now();
    if (now - client.lastMessageTime < CONFIG.RATE_LIMIT_MS) {
      safeSend(ws, { type: "error", code: "RATE_LIMITED", message: "发送太频繁" });
      return;
    }
    client.lastMessageTime = now;

    if (!envelope.type) return;

    switch (envelope.type) {

      case "message": {
        if (!envelope.to || !envelope.payload) {
          safeSend(ws, { type: "error", code: "BAD_REQUEST", message: "缺少收件人或消息体" });
          return;
        }
        const payloadStr = typeof envelope.payload === "string" ? envelope.payload : JSON.stringify(envelope.payload);
        if (Buffer.byteLength(payloadStr) > CONFIG.MAX_MESSAGE_BYTES) {
          safeSend(ws, { type: "error", code: "TOO_LARGE", message: "消息超过大小限制" });
          return;
        }
        const messageId = crypto.randomUUID();
        relayMessage(userId, envelope.to, {
          type: "message", id: messageId, from: userId, to: envelope.to,
          payload: envelope.payload, ts: Date.now(),
        });
        safeSend(ws, { type: "ack", id: messageId, status: "relayed" });
        break;
      }

      case "typing": {
        if (!envelope.to) return;
        relayMessage(userId, envelope.to, { type: "typing", from: userId });
        break;
      }

      case "call-offer":
      case "call-answer":
      case "call-end": {
        if (!envelope.to || !envelope.payload) return;
        relayMessage(userId, envelope.to, { type: envelope.type, from: userId, payload: envelope.payload });
        break;
      }

      default:
        safeSend(ws, { type: "error", code: "UNKNOWN_TYPE", message: `未知消息类型: ${envelope.type}` });
    }
  }

  /* ---------- 中继与广播 ---------- */

  function relayMessage(fromUserId, toUserId, message) {
    const target = store.online.get(toUserId);
    if (target && target.ws && target.ws.readyState === 1) {
      if (process.env.RELAY_DEBUG) console.log(`[relay] ${message.type} ${fromUserId.slice(0, 8)} -> ${toUserId.slice(0, 8)} [online]`);
      target.ws.send(JSON.stringify(message));
      return;
    }
    if (process.env.RELAY_DEBUG) console.log(`[relay] ${message.type} ${fromUserId.slice(0, 8)} -> ${toUserId.slice(0, 8)} [offline-queued]`);
    // 对方离线：仅暂存端到端加密的密文信封（message/key-exchange），服务端无法读取内容
    if (message.type === "message" || message.type === "key-exchange") {
      queueOffline(toUserId, message);
    }
  }

  function broadcastPresence(userId, online) {
    const payload = JSON.stringify({ type: "presence", userId, online });
    for (const [clientWs, meta] of clients) {
      if (meta.userId !== userId && clientWs.readyState === 1) {
        clientWs.send(payload);
      }
    }
  }

  /* ---------- 定期清理 ---------- */

  setInterval(() => {
    store.cleanExpiredSessions(CONFIG.TOKEN_TTL_MS);
    for (const [clientWs, meta] of clients) {
      if (clientWs.readyState !== 1) {
        clients.delete(clientWs);
        store.setOffline(meta.userId);
        broadcastPresence(meta.userId, false);
      }
    }
  }, CONFIG.CLEANUP_INTERVAL_MS);

  store.offlineQueuedDebug = () => Object.fromEntries([...offlineQueue.entries()].map(([id, list]) => [store.getUser(id)?.username || id, list.length]));
  console.log(`[relay] WebSocket 就绪: ws://0.0.0.0:${CONFIG.HTTP_PORT}${CONFIG.WS_PATH} (PUBLIC_URL: ${CONFIG.PUBLIC_URL})`);
  return wss;
}

module.exports = { createRelayServer };
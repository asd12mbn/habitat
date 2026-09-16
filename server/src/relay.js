const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const CONFIG = require("./config");
const store = require("./store");

function createRelayServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: CONFIG.WS_PATH });

  const clients = new Map(); // ws -> { userId, lastMessageTime }

  function safeSend(ws, data) {
    if (ws.readyState === 1) ws.send(JSON.stringify(data));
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

    const now = Date.now();
    if (now - client.lastMessageTime < CONFIG.RATE_LIMIT_MS) {
      safeSend(ws, { type: "error", code: "RATE_LIMITED", message: "发送太频繁" });
      return;
    }
    client.lastMessageTime = now;

    let envelope;
    try {
      envelope = JSON.parse(raw.toString());
    } catch {
      safeSend(ws, { type: "error", code: "BAD_JSON", message: "消息格式错误" });
      return;
    }

    if (!envelope.type) return;

    switch (envelope.type) {

      case "ping": {
        safeSend(ws, { type: "pong", ts: Date.now() });
        break;
      }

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

      case "key-exchange": {
        if (!envelope.to || !envelope.payload) return;
        relayMessage(userId, envelope.to, { type: "key-exchange", from: userId, payload: envelope.payload });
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
      target.ws.send(JSON.stringify(message));
    }
    // ⚠️ 离线消息不存储——与「隐私模式·不记录」理念一致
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

  console.log(`[relay] WebSocket 就绪: ws://0.0.0.0:${CONFIG.HTTP_PORT}${CONFIG.WS_PATH}`);
  return wss;
}

module.exports = { createRelayServer };
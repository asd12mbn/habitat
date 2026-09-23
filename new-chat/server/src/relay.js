const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const CONFIG = require("./config");
const store = require("./store");
const push = require("./push");

/* WebRTC 信令类型：属于连接建立的必需握手，不能参与普通消息限流，
   否则「发完消息立刻拨号」这类场景会因 200ms 间隔被丢弃，导致对方不响铃。

   recall（撤回）也归入信令：它必须紧跟用户点击立刻送达。
   放在普通消息通道里会被 200ms 间隔卡住，对端看到「消息还在」的窗口期
   就会拉长；而且它本身不携带任何内容（只有一个消息 id），
   和 call-* 一样属于控制面而非数据面。 */
/* read（已读回执）也归入信令：它只带消息 id，不含任何内容，
   和 recall 一样属于控制面。走普通消息通道会被 200ms 间隔卡住，
   对方看到「已读」就会慢半拍。 */
const SIGNAL_TYPES = new Set(["call-offer", "call-answer", "call-ice", "call-end", "key-exchange", "recall", "read", "delivered"]);

/** 客户端自带 id 的白名单校验：1~64 位、只含字母数字与 - _ 。 */
function normalizeMessageId(raw) {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  if (!id || id.length > 64) return null;
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
}

/* 一条已读回执最多带多少个消息 id。
   与前端 sendReadReceipts 的 slice(0,100) 保持一致：
   一次会话里未读上百条时不至于把这条信令撑成几百 KB，
   多出来的下一轮（切回前台 / 收到新消息）自然会补上。 */
const MAX_READ_IDS = 100;

function createRelayServer(httpServer) {
  // maxPayload 略高于业务上限：让超大消息能进入业务层，从而返回友好的 TOO_LARGE 错误，
  // 而不是在协议层直接断开连接（否则前端只会看到「连接已断开」，无从提示用户）
  const wss = new WebSocketServer({
    server: httpServer,
    path: CONFIG.WS_PATH,
    maxPayload: CONFIG.MAX_MESSAGE_BYTES * 2,
  });

  const clients = new Map(); // ws -> { userId, lastMessageTime, lastTypingTime, signalWindows, isAlive }

  /* WS 一次性票据：避免长期 token 出现在 URL、浏览器历史与 nginx 日志中 */
  const tickets = new Map(); // ticket -> { userId, expiresAt }

  function issueTicket(userId) {
    const ticket = crypto.randomBytes(24).toString("base64url");
    tickets.set(ticket, { userId, expiresAt: Date.now() + CONFIG.WS_TICKET_TTL_MS });
    return ticket;
  }

  function consumeTicket(ticket) {
    const entry = tickets.get(ticket);
    if (!entry) return null;
    tickets.delete(ticket); // 一次性
    if (entry.expiresAt < Date.now()) return null;
    return store.getUser(entry.userId);
  }

  // 定期清理过期票据
  setInterval(() => {
    const now = Date.now();
    for (const [ticket, entry] of tickets) if (entry.expiresAt < now) tickets.delete(ticket);
  }, 30_000).unref?.();

  /* ---------- 离线队列 ---------- */
  let offlineTotal = 0;
  const offlineQueue = new Map(); // userId -> [{ envelope, ts }]，仅暂存密文信封，服务端不可读

  function safeSend(ws, data) {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(data)); } catch { /* 忽略写入失败，close 事件会兜底清理 */ }
    }
  }

  function queueOffline(userId, envelope) {
    const now = Date.now();
    const list = (offlineQueue.get(userId) || []).filter((item) => now - item.ts < CONFIG.OFFLINE_QUEUE_TTL_MS);
    list.push({ envelope, ts: now });
    while (list.length > CONFIG.OFFLINE_QUEUE_LIMIT) {
      list.shift();
      /* 内存里挤掉一条，聊天库里也要跟着删 —— 否则两边对不上，
         重启后会「复活」一条早该被淘汰的旧消息。 */
      store.dropOldestOffline(userId, 1);
    }

    // 全局上限保护：超出时丢弃最旧的整批，避免内存被撑爆
    if (offlineTotal + 1 > CONFIG.OFFLINE_QUEUE_TOTAL_LIMIT) {
      const oldestKey = offlineQueue.keys().next().value;
      if (oldestKey !== undefined) {
        offlineTotal -= offlineQueue.get(oldestKey).length;
        offlineQueue.delete(oldestKey);
        store.clearOffline(oldestKey);
      }
    }
    offlineTotal += 1;
    offlineQueue.set(userId, list);

    /* 落库到聊天库（relay.db）。存的是**服务端解不开的密文**，
       与内存里那份完全一致。这样进程重启不会把待投递的消息弄丢。 */
    store.persistOffline(userId, envelope, now);
  }

  function flushOffline(userId, ws) {
    const list = offlineQueue.get(userId);
    if (!list || !list.length) return;
    offlineQueue.delete(userId);
    offlineTotal -= list.length;
    for (const item of list) safeSend(ws, item.envelope);
    /* ⚠️ count 只数**真正的消息**，不能数 key-exchange 信令。
       两者同在一个队列里（key-exchange 也必须能穿透离线，否则
       「对方离线期间我先发消息」会让双方永远换不齐密钥），
       但信令**不是一条消息**。把它算进 count 的后果是用户看到
       「已收到 3 条离线消息」，而界面里一条正文都没有 ——
       那 3 条全是公钥。这正是「有收到离线消息的提示，但是没有消息」
       最直接的一个来源。 */
    const messageCount = list.filter((item) => item.envelope?.type === "message").length;
    safeSend(ws, { type: "offline-delivered", count: messageCount });
    /* 投递成功才清库。先发后清 —— 反过来的话，
       发送中途断线就变成「内存里没有、库里也没有」，消息直接消失。 */
    store.clearOffline(userId);
  }

  /* 启动时把上次进程遗留的待投递信封读回来。
     在此之前离线队列是纯内存的：**服务一重启，对方离线期间发的消息就没了**，
     而且没有任何提示。现在它们落在聊天库里，重启后照常补投。 */
  for (const { userId, envelope, ts } of store.loadAllOffline()) {
    const list = offlineQueue.get(userId) || [];
    list.push({ envelope, ts });
    offlineQueue.set(userId, list);
    offlineTotal += 1;
  }
  if (offlineTotal) console.log(`[relay] 从聊天库恢复了 ${offlineTotal} 条待投递消息`);

  /* ---------- 连接建立 ---------- */
  wss.on("connection", (ws, req) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    } catch {
      ws.close(4000, "Bad Request");
      return;
    }

    // 优先使用一次性票据；兼容旧客户端直接传 token
    const ticket = url.searchParams.get("ticket");
    const token = url.searchParams.get("token");
    const user = ticket ? consumeTicket(ticket) : store.authByToken(token);

    if (!user) {
      safeSend(ws, { type: "error", code: "UNAUTHORIZED", message: "身份验证失败，请重新登录" });
      ws.close(4001, "Unauthorized");
      return;
    }

    const userId = user.id;
    const client = { userId, lastMessageTime: 0, lastTypingTime: 0, signalWindows: {}, isAlive: true };
    clients.set(ws, client);
    store.setOnline(userId, ws, /Mobi|Android|iPhone|iPad/i.test(req.headers["user-agent"] || "") ? "mobile" : "desktop");
    broadcastPresence(userId, true);

    safeSend(ws, {
      type: "hello",
      user: store.getUser(userId),
      onlineUsers: store.getOnlineUserIds().filter((id) => id !== userId),
      /* 已在线的人当前的自选状态。
         少了这份名单，新上线的人只能全部按「在线」显示，
         要等对方下次切换状态才会纠正 —— 刷新页面后状态就丢了。 */
      statuses: store.getStatusMap(),
      iceServers: CONFIG.ICE_SERVERS,
    });
    flushOffline(userId, ws);

    ws.on("pong", () => { client.isAlive = true; });

    ws.on("message", (raw) => {
      try {
        client.isAlive = true;
        handleClientMessage(ws, userId, raw);
      } catch (error) {
        console.error("[relay] 处理消息异常:", error.message);
        safeSend(ws, { type: "error", code: "INTERNAL", message: "服务器内部错误" });
      }
    });

    const cleanup = () => {
      if (!clients.has(ws)) return;
      clients.delete(ws);
      // 仅当当前在线连接就是这条时，才标记离线（防止多端互踢）
      if (store.online.get(userId)?.ws === ws) {
        store.setOffline(userId);
        broadcastPresence(userId, false);
      }
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);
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
    if (!envelope || typeof envelope !== "object" || !envelope.type) return;

    if (envelope.type === "ping") {
      safeSend(ws, { type: "pong", ts: Date.now() });
      return;
    }

    /* 自选状态（在线 / 离开 / 隐身）。
       为什么单独一条通道：它不是发给某个人的，而是要广播给所有其他人，
       塞进「必须带 to」的信令通道里语义就不对了；
       同时它必须**立刻**送达 —— 用户点了「离开」，对方那边要马上看到，
       走 200ms 限流的普通消息通道会明显滞后。
       限流沿用信令的滑动窗口，防止脚本疯狂刷状态。 */
    if (envelope.type === "status") {
      if (!allowSignal(client, "status")) {
        safeSend(ws, { type: "error", code: "RATE_LIMITED", message: "状态切换过于频繁" });
        return;
      }
      if (!store.setStatus(userId, envelope.status)) {
        safeSend(ws, { type: "error", code: "BAD_STATUS", message: "无效的状态值" });
        return;
      }
      broadcastStatus(userId, envelope.status);
      return;
    }

    /* 文件分片。
       既不能走普通消息（200ms 限流 + 离线队列会被分片挤爆），
       也不该占用信令的滑动窗口（那会挤掉 ICE 候选与密钥交换，
       表现为「传文件时通话连不上」）。所以给它一条独立通道：
       独立限流、独立大小上限、且**不进离线队列** ——
       对方不在线就直接告诉发送方，让前端如实提示，而不是假装送达。 */
    if (envelope.type === "file") {
      if (!allowFileChunk(client)) {
        safeSend(ws, { type: "error", code: "RATE_LIMITED", message: "文件发送过于频繁" });
        return;
      }
      if (!envelope.to) return;
      const payload = envelope.payload;
      if (!payload || typeof payload.ct !== "string") return;
      if (Buffer.byteLength(payload.ct) > CONFIG.MAX_FILE_CHUNK_BYTES) {
        safeSend(ws, { type: "error", code: "TOO_LARGE", message: "分片超过大小限制" });
        return;
      }
      const target = store.online.get(envelope.to);
      if (!target || !target.ws || target.ws.readyState !== 1) {
        safeSend(ws, { type: "error", code: "PEER_OFFLINE", message: "对方不在线，文件未送达" });
        return;
      }
      safeSend(target.ws, { type: "file", from: userId, payload, ts: Date.now() });
      return;
    }

    /* WebRTC 与密钥交换信令：不参与 200ms 普通限流，改用宽松的滑动窗口防刷。
       这是修复「发完消息立即拨号 → 呼叫被静默丢弃」的关键。 */
    if (SIGNAL_TYPES.has(envelope.type)) {
      /* 按类型分窗限流：call-* 不能被 receipt / key-exchange 挤掉，
         否则表现就是「通话一直卡在正在连接」（见 allowSignal 的注释）。 */
      if (!allowSignal(client, envelope.type)) {
        safeSend(ws, { type: "error", code: "RATE_LIMITED", message: "信令发送过于频繁" });
        return;
      }
      if (!envelope.to) return;

      switch (envelope.type) {
        case "key-exchange": {
          /* 密钥交换信令必须能穿透：它承载的是公钥（不是密文内容），
             且首条消息、重连、对端换密钥后都需要它。
             之前若对方已离线，信令会被静默丢弃 —— 双方都在等对方先发，
             永久卡死；现在改为入离线队列，等对端上线一并送达。 */
          const payload = envelope.payload;
          if (!payload || (!payload.publicKey && !payload.needKey)) return;
          relayMessage(userId, envelope.to, { type: "key-exchange", from: userId, payload });
          return;
        }
        case "call-ice":
          if (!envelope.payload) return;
          relayMessage(userId, envelope.to, { type: "call-ice", from: userId, payload: envelope.payload });
          return;
        case "call-end":
          relayMessage(userId, envelope.to, { type: "call-end", from: userId, payload: envelope.payload || { reason: "hangup" } });
          return;
        case "recall": {
          /* 撤回信令：只带消息 id，不含任何明文，服务端无从读取内容。
             必须校验 id 存在 —— 空的 recall 会让对端去「撤回」一条
             根本不存在的消息，属于纯粹的无意义广播。 */
          if (!envelope.payload?.id) return;
          relayMessage(userId, envelope.to, { type: "recall", from: userId, payload: { id: String(envelope.payload.id) } });
          return;
        }
        case "read": {
          /* 已读回执：只有一串消息 id，服务端依旧读不到任何内容。
             校验三件事，缺一不可：
               1. ids 必须是非空数组 —— 空回执是纯噪声；
               2. 长度封顶 —— 否则一条信令就能把对端打爆，
                  而它走的是「不限 200ms 间隔」的信令通道，比普通消息更危险；
               3. 每个 id 必须是非空字符串 —— 对端拿 id 去本地匹配消息，
                  传个数字或空串会让匹配永远失败，表现为「明明看了却显示未读」。 */
          const ids = envelope.payload?.ids;
          if (!Array.isArray(ids) || ids.length === 0) return;
          const clean = ids.slice(0, MAX_READ_IDS)
            .map((id) => String(id))
            .filter((id) => id.length > 0 && id.length <= 128);
          if (!clean.length) return;
          relayMessage(userId, envelope.to, { type: "read", from: userId, payload: { ids: clean } });
          return;
        }
        case "delivered": {
          /* 端到端送达确认：接收方**真正解出消息之后**回给发送方。
             为什么不能只用服务端自己发的那个 ack：服务端只看目标 socket 的
             readyState === 1，而手机切网络 / 进后台时 TCP 会**静默死亡**
             （没有 FIN），服务端要等心跳超时（默认 90s）才发现。
             这期间消息全写进死 socket，却照样回 status:"delivered" ——
             发送方看到「已送达」，对方却什么都没收到。这正是
             「网络波动时消息显示已送达但对方收不到」的根因。

             只有接收方的回执才代表「真的到了」。与 read 同理，
             只带消息 id，服务端读不到任何内容。 */
          const ids = envelope.payload?.ids;
          if (!Array.isArray(ids) || ids.length === 0) return;
          const clean = ids.slice(0, MAX_READ_IDS)
            .map((id) => String(id))
            .filter((id) => id.length > 0 && id.length <= 128);
          if (!clean.length) return;
          relayMessage(userId, envelope.to, { type: "delivered", from: userId, payload: { ids: clean } });
          return;
        }
        case "call-offer":
        case "call-answer": {
          if (!envelope.payload) return;
          const delivered = relayMessage(userId, envelope.to, { type: envelope.type, from: userId, payload: envelope.payload });
          /* 对方离线（页面被冻结 / 已关掉）时，推一条系统通知 ——
             这是他唯一还能收到提醒的方式，页面内的铃声/震动/通知全都依赖页面活着。

             只有**主叫的 offer** 值得推：answer / ice / end 都是通话建立之后的事，
             对方不在线的话本来也没有意义。
             fire-and-forget —— 推送慢或失败绝不能拖住信令转发。 */
          if (envelope.type === "call-offer" && !delivered) {
            notifyOfflineCall(envelope.to, envelope.payload).catch((error) => {
              console.warn("[push] 离线来电提醒失败", error?.message || error);
            });
          }
          return;
        }
      }
      return;
    }

    /* 普通消息：保持最小发送间隔。
       ⚠️ typing 必须排除在外 —— 理由见下面 typing 分支的注释。 */
    const now = Date.now();
    const isTyping = envelope.type === "typing";
    if (!isTyping && now - client.lastMessageTime < CONFIG.RATE_LIMIT_MS) {
      safeSend(ws, { type: "error", code: "RATE_LIMITED", message: "发送太频繁" });
      return;
    }
    if (!isTyping) client.lastMessageTime = now;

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
        /* 发送端本地生成的 id 优先：同一条消息两端必须同一个 id，
           否则「已读回执」回来时对不上号（对端回执的是它收到的 id）。
           只有客户端没给或给得不合规时才由服务端兜底生成 ——
           不接受任意字符串，避免超长 id 或异常字符污染离线队列与回执匹配。 */
        const messageId = normalizeMessageId(envelope.id) || crypto.randomUUID();
        const delivered = relayMessage(userId, envelope.to, {
          type: "message", id: messageId, from: userId, to: envelope.to,
          payload: envelope.payload, ts: Date.now(),
        });
        safeSend(ws, { type: "ack", id: messageId, status: delivered ? "delivered" : "queued" });
        break;
      }

      case "typing": {
        if (!envelope.to) return;
        /* typing 走**独立**的节流，不占消息的发送预算。
           这是「消息明明发出去了、对方却收不到」的真根因：

             客户端在输入过程中会持续发 typing；用户打完字点发送时，
             那条 message 距离上一个 typing 往往不足 RATE_LIMIT_MS(200ms)，
             于是被上面那道限流**直接拒掉** —— 消息永远到不了对方。
             而本机因为先建了本地记录、显示「已发送」，看起来一切正常，
             用户完全无从察觉。

           typing 本身是低价值的高频信号（对方只看到一个「正在输入」），
           单独按 500ms 节流足够，不需要跟真正的消息抢同一个窗口。 */
        if (now - (client.lastTypingTime || 0) < 500) return;
        client.lastTypingTime = now;
        relayMessage(userId, envelope.to, { type: "typing", from: userId });
        break;
      }

      default:
        safeSend(ws, { type: "error", code: "UNKNOWN_TYPE", message: `未知消息类型: ${envelope.type}` });
    }
  }

  /**
   * 信令限流：**按用途分窗**，而不是所有信令挤一个窗口。
   *
   * 为什么必须分开：WebRTC 的 ICE 候选是「连上之前一直在发」的，
   * 一旦窗口被别的信令吃满，call-offer / call-ice 会被直接拒掉 ——
   * 表现就是「通话一直卡在正在连接」，而且重试也没用（下一轮照样被吃满）。
   *
   * 这个坑在文件分片上已经踩过一次（见 allowFileChunk 的注释：
   * 「共用窗口会导致传大文件时把 ICE 候选挤掉」）。后来加的
   * read / delivered 回执又把它带了回来：
   * 对方离线期间积压的消息在重连时会一次性补投，接收方**每收一条就回一条
   * delivered** —— 几十条回执在瞬间打满窗口，此时拨号必被拒。
   */
  const SIGNAL_CATEGORY = {
    "call-offer": "call", "call-answer": "call", "call-ice": "call", "call-end": "call",
    "key-exchange": "key",
    recall: "misc",
    read: "receipt", delivered: "receipt",
  };
  const SIGNAL_LIMITS = {
    /* 通话：ICE 候选天然偏多，给足额度。这是**最不能被饿死**的一类。 */
    call: [CONFIG.SIGNAL_BURST_LIMIT, CONFIG.SIGNAL_WINDOW_MS],
    /* 密钥交换：正常几轮就结束，给一个小额度防刷即可 */
    key: [40, CONFIG.SIGNAL_WINDOW_MS],
    /* 回执：量大但单个极廉价（只带 id），额度给宽，反正它只影响自己那一窗 */
    receipt: [240, CONFIG.SIGNAL_WINDOW_MS],
    misc: [40, CONFIG.SIGNAL_WINDOW_MS],
  };

  function allowSignal(client, type) {
    const category = SIGNAL_CATEGORY[type] || "misc";
    const [limit, windowMs] = SIGNAL_LIMITS[category] || SIGNAL_LIMITS.misc;
    const now = Date.now();
    if (!client.signalWindows) client.signalWindows = {};
    const win = (client.signalWindows[category] || []).filter((t) => now - t < windowMs);
    client.signalWindows[category] = win;
    if (win.length >= limit) return false;
    win.push(now);
    return true;
  }

  /**
   * 文件分片限流：和信令**分开计数**。
   * 共用窗口会导致「传大文件时把 ICE 候选挤掉」—— 表现为传文件期间通话连不上。
   */
  function allowFileChunk(client) {
    const now = Date.now();
    if (!client.fileWindow) client.fileWindow = [];
    client.fileWindow = client.fileWindow.filter((t) => now - t < CONFIG.FILE_WINDOW_MS);
    if (client.fileWindow.length >= CONFIG.FILE_BURST_LIMIT) return false;
    client.fileWindow.push(now);
    return true;
  }

  /* ---------- 中继与广播 ---------- */

  /** 返回 true 表示已实时投递，false 表示已入离线队列 */
  /**
   * 对方离线时的来电提醒（走 Web Push）。
   *
   * ⚠️ 推送正文**刻意不带对方的名字**。
   * Web Push 的载荷必须交给推送服务（FCM / APNs / Mozilla）投递，服务端能看到内容。
   * 这个 App 的立身之本是端到端加密 —— 把昵称通过第三方明文发出去，
   * 和「服务器读不到你的消息」这个承诺自相矛盾。
   * 所以只说「有人邀请你语音/视频通话」，是谁等用户打开应用后自己看。
   * （代价是通知栏信息少一点；这是刻意的取舍，不是遗漏。）
   */
  async function notifyOfflineCall(toUserId, payload) {
    if (!push.isAvailable()) return;
    await push.sendToUser(toUserId, {
      kind: "call",
      title: payload?.video ? "有人邀请你视频通话" : "有人邀请你语音通话",
      body: "打开应用即可接听",
      tag: "habitat-call",
      url: "/",
    });
  }

  function relayMessage(fromUserId, toUserId, message) {
    const target = store.online.get(toUserId);
    if (target && target.ws && target.ws.readyState === 1) {
      safeSend(target.ws, message);
      return true;
    }
    // 对方离线：仅暂存端到端加密的密文信封，服务端无法读取内容
    if (message.type === "message" || message.type === "key-exchange") {
      queueOffline(toUserId, message);
    }
    return false;
  }

  function broadcastPresence(userId, online) {
    const payload = JSON.stringify({
      type: "presence",
      userId,
      online,
      /* 带上自选状态，让对端一次就能算出该显示「在线 / 离开 / 离线」。
         少了它，对端只能显示二值的在线离线 —— 正是「切了状态对方看不到」的根因。 */
      status: store.getStatus(userId),
    });
    for (const [clientWs, meta] of clients) {
      if (meta.userId !== userId && clientWs.readyState === 1) {
        /* 广播失败不能一点痕迹都不留：丢一帧 presence，
           对端就看不到这次上下线 —— 症状和「状态切换对方收不到」一模一样，
           而空 catch 会让它彻底无从查起。 */
        try { clientWs.send(payload); } catch (error) {
          console.warn("[relay] presence 广播失败", meta.userId, error?.message || error);
        }
      }
    }
  }

  function broadcastStatus(userId, status) {
    const payload = JSON.stringify({ type: "status", userId, status });
    for (const [clientWs, meta] of clients) {
      if (meta.userId !== userId && clientWs.readyState === 1) {
        try { clientWs.send(payload); } catch (error) {
          console.warn("[relay] status 广播失败", meta.userId, error?.message || error);
        }
      }
    }
  }

  /* ---------- 定期清理 + 心跳探活 ---------- */

  const timer = setInterval(() => {
    const removed = store.cleanExpiredSessions();
    if (removed && CONFIG.IS_PROD === false && process.env.RELAY_DEBUG) {
      console.log(`[relay] 清理过期会话 ${removed} 条`);
    }
    /* 聊天库里的过期信封也要清 —— 内存里的那份是按 TTL 过滤的，
       落库的那份不会自己过期，不清就会越积越多。 */
    const pruned = store.pruneOffline(CONFIG.OFFLINE_QUEUE_TTL_MS);
    if (pruned) console.log(`[relay] 清理过期离线消息 ${pruned} 条`);
    for (const [clientWs, meta] of clients) {
      if (meta.isAlive === false) {
        clientWs.terminate();
        continue;
      }
      meta.isAlive = false;
      try { clientWs.ping(); } catch { /* ignore */ }
    }
  }, CONFIG.CLEANUP_INTERVAL_MS);
  timer.unref?.();

  /* 关闭时停止定时器，避免进程无法退出 */
  wss.on("close", () => clearInterval(timer));

  console.log(`[relay] WebSocket 就绪: ${CONFIG.WS_PATH}  (ICE: ${CONFIG.ICE_SERVERS.length} 组${CONFIG.ICE_SERVERS.some(s => [].concat(s.urls).some(u => String(u).startsWith("turn"))) ? "，含 TURN" : "，仅 STUN"})`);
  /**
   * 主动给某个在线用户推一条消息（不在线就丢弃）。
   *
   * 用于「对方接受了你的好友请求」这类**服务端发起**的通知：
   * 没有它的话，发起方要等下次刷新页面才会看到新好友 ——
   * 而用户的心理预期是「对方一点接受，我这边立刻出现」。
   */
  function notify(userId, message) {
    const target = store.online.get(userId);
    if (target && target.ws && target.ws.readyState === 1) {
      safeSend(target.ws, message);
      return true;
    }
    return false;
  }

  /**
   * 把一条轻量事件广播给**指定用户的在线好友**。
   *
   * 为什么需要（而不是复用 broadcastPresence/broadcastStatus）：
   * 那两个是「按事件发生者广播给所有在线的人」，不区分好友关系；
   * 而头像属于资料，只该给**好友**看 —— 广播给全站在线用户等于
   * 把「谁改了头像、什么头像」泄露给非好友（本应用连用户名都是
   * 靠好友码才能找到的，这一点必须守住）。
   *
   * 载荷刻意只带 `userId` 与**头像本身**，不带昵称/用户名等其它资料 ——
   * 「对方同步看见头像」所需的最小集。前端拿到后只更新对应好友那一格。
   *
   * 头像附带一个 size 上限：data URL 可能几万字符，
   * 全站好友同时在线时这是一笔真实带宽（但只在**用户主动改头像**时发生，
   * 频率极低，远好过「改了对方要刷新才看得到」）。
   */
  function broadcastToFriends(userId, message) {
    let friendIds;
    try { friendIds = new Set(store.getFriendIds(userId)); } catch { return 0; }
    if (!friendIds.size) return 0;
    const payload = JSON.stringify(message);
    let sent = 0;
    for (const [clientWs, meta] of clients) {
      if (meta.userId === userId) continue;
      if (!friendIds.has(meta.userId)) continue;
      if (clientWs.readyState !== 1) continue;
      try { clientWs.send(payload); sent += 1; } catch (error) {
        /* 丢一条只影响「对方头像晚一会儿更新」，不影响消息与通话，
           所以只 warn 不抛。但**必须留痕** —— 空 catch 会让这类
           「对方看不到」的问题无从查起（见 PITFALLS B 区）。 */
        console.warn("[relay] 资料广播失败", meta.userId, error?.message || error);
      }
    }
    return sent;
  }

  return { wss, issueTicket, notify, broadcastToFriends };
}

module.exports = { createRelayServer };

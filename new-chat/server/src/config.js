const path = require("path");
/* TURN 连通性自检要发 STUN 请求，需要随机事务 id */
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");

/* ---------- 环境变量解析工具 ---------- */

/** 去掉包裹的引号（"x" / 'x'）并 trim，避免 ".env 写了引号导致字面量被当成值" */
function unquote(value) {
  if (value == null) return value;
  let v = String(value).trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  return v;
}

function num(raw, fallback) {
  const v = Number.parseInt(unquote(raw), 10);
  return Number.isFinite(v) ? v : fallback;
}

function bool(raw, fallback = false) {
  const v = unquote(raw);
  if (v == null || v === "") return fallback;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

/* ---------- 运行环境 ---------- */

const NODE_ENV = unquote(process.env.NODE_ENV) || "development";
const IS_PROD = NODE_ENV === "production";

const WS_PATH = "/relay";
/* 兜底值必须和项目约定一致。
   这里以前是 3000 —— 忘了 `cp .env.example .env` 时应用会静默监听 3000，
   而 nginx 反代的是 3101，于是 502；现象和「服务没起来」一模一样，
   很容易往错误方向排查。兜底值没有理由跟别处不一样。 */
const HTTP_PORT = num(process.env.PORT, 3101);
const HOST = unquote(process.env.HOST) || "0.0.0.0";

/* 数据库路径：环境变量优先，默认落在项目内 data/ 目录（跨平台，无需 D 盘） */
/* ---------- 数据分区（#13′） ----------
 *
 * 之前所有东西挤在 data/habitat.db 一个文件里：账号、会话令牌、好友关系、
 * 离线消息……「运行数据」和「聊天数据」混在一起。改成分库：
 *
 *   data/db/app.db    —— 运行数据：账号、会话令牌、好友关系
 *   data/db/relay.db  —— 聊天数据：待投递的密文信封（离线队列）
 *
 * 两个库用 ATTACH 挂在同一个连接上，跨库查询照常写（见 store.js）。
 *
 * 为什么离线队列要单独落库、而不是继续放内存：
 *   它本来就是纯内存的 Map，**进程一重启，所有待投递的密文就没了** ——
 *   对方离线期间发的消息会在服务重启后静默消失。这既是数据可靠性问题，
 *   也正好是「聊天数据应当与运行数据分开」的天然分界线。
 *
 * 老部署的 data/habitat.db 由 store.js 在启动时自动搬迁，不会「数据不见了」。
 */
const DB_DIR = path.join(ROOT, "data", "db");
const DB_PATH = unquote(process.env.DB_PATH) || path.join(DB_DIR, "app.db");
/* 测试用临时库时（DB_PATH 指向别处）让聊天库跟着走，避免污染真实数据 */
const RELAY_DB_PATH = unquote(process.env.RELAY_DB_PATH) ||
  (unquote(process.env.DB_PATH) ? `${DB_PATH}.relay.db` : path.join(DB_DIR, "relay.db"));

/* 反向代理层数：nginx 单层反代填 1；直连公网填 0。
   切勿使用 true —— 那会让客户端伪造 X-Forwarded-For 绕过 IP 限流。 */
const TRUST_PROXY = (() => {
  const raw = unquote(process.env.TRUST_PROXY);
  if (raw === undefined || raw === "" || raw === "true") return 1; // 默认按 nginx 单层反代处理
  if (raw === "false") return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : 1;
})();
const CORS_ORIGIN = (unquote(process.env.CORS_ORIGIN) || "")
  .split(",")
  .map((s) => unquote(s))
  .filter(Boolean);

/* ICE 服务器：支持 STUN/TURN，多个用逗号分隔；TURN 需 TURN_USERNAME/TURN_CREDENTIAL
 *
 * ⚠️ 这里给的是**多台**默认 STUN，别退回只写一台 ——
 * 浏览器对多台 STUN 是**并行**发起 Binding 请求、谁先回用谁，
 * 所以多配几台不会互相拖慢，反而两件事同时变好：
 *   · 延迟：取最快的那台（实测 2026-09-21，国内各 5 次取中位）
 *       stun:dkj0314.online:3478         43ms（自家服务器，顺带确认它活着）
 *       stun:stun.miwifi.com:3478        39ms
 *       stun:stun.chat.bilibili.com:3478 45ms
 *       stun:stun.l.google.com:19302    104ms、最差 213ms ← 原来只配了这台
 *   · 可用性：某台被网络屏蔽时（国内访问 Google 服务时好时坏），
 *     ICE 收集会走满一整套重传超时才放弃 —— 用户看到的是「点了接听
 *     干等好几秒才连上」。多台并存时其余几台照常应答，这个等待就没了。
 *
 * 自家那台排第一：它同时是 TURN（coturn 在 3478 上应答 STUN Binding），
 * 所以这一次探测同时也验证了「中转服务是活的」。 */
const DEFAULT_ICE_SERVERS =
  "stun:dkj0314.online:3478,stun:stun.miwifi.com:3478,stun:stun.chat.bilibili.com:3478,stun:stun.l.google.com:19302";
const ICE_SERVERS = (unquote(process.env.ICE_SERVERS) || DEFAULT_ICE_SERVERS)
  .split(",")
  .map((s) => unquote(s))
  .filter(Boolean);
const TURN_URLS = (unquote(process.env.TURN_URLS) || "").split(",").map((s) => unquote(s)).filter(Boolean);
const TURN_USERNAME = unquote(process.env.TURN_USERNAME) || "";
const TURN_CREDENTIAL = unquote(process.env.TURN_CREDENTIAL) || "";

function buildIceServers() {
  const stunUrls = ICE_SERVERS.filter((u) => !u.startsWith("turn:") && !u.startsWith("turns:"));
  const turnUrls = [...ICE_SERVERS.filter((u) => u.startsWith("turn:") || u.startsWith("turns:")), ...TURN_URLS];
  const servers = [];
  if (stunUrls.length) servers.push({ urls: stunUrls });
  if (turnUrls.length) {
    /* ⚠️ 缺凭据的 TURN **不能下发**。
       浏览器遇到 turn:/turns: 地址但没有 username/credential 时，
       `new RTCPeerConnection(...)` 会直接抛 InvalidAccessError ——
       不是「尝试后回退」，是**整个通话起不来**，而且报错信息完全不提配置问题。
       实测踩过：本地 .env 只填了 TURN_URLS 没填凭据，点通话按钮毫无反应。
       宁可不给 TURN（退回 P2P），也不能给一个会让通话彻底挂掉的配置。 */
    if (TURN_USERNAME && TURN_CREDENTIAL) {
      servers.push({ urls: turnUrls, username: TURN_USERNAME, credential: TURN_CREDENTIAL });
    } else if (!servers.length) {
      /* 连 STUN 都没有时（.env 里只写了 turn: 又没给凭据），
         至少给几台公共 STUN，避免完全裸奔 —— 与上面的默认清单一致。 */
      servers.push({ urls: [
        "stun:dkj0314.online:3478",
        "stun:stun.miwifi.com:3478",
        "stun:stun.chat.bilibili.com:3478",
        "stun:stun.l.google.com:19302",
      ] });
    }
  }
  return servers;
}

/* TURN 配置的完整性检查。
 *
 * 这里**不报错退出**（只有 STUN 时同网段仍然能用），只是把「配了但不会生效」
 * 这种事在启动日志里说清楚。之所以要管：
 *
 *   1. 只填 TURN_URLS、忘了 TURN_USERNAME/TURN_CREDENTIAL ——
 *      buildIceServers 会照样下发一个**没有凭据的 TURN**。浏览器会尝试连接、
 *      认证失败、静默回退，界面上完全看不出来。症状和「压根没配 TURN」
 *      一模一样：跨网络通话接通了却没声音没画面。这是最难查的那类故障。
 *   2. 只填了用户名密码、忘了 TURN_URLS —— 被静默忽略，用户以为配好了。
 *
 * 两者都是「配置写错但没有任何提示」，所以在这里补一声。 */
const turnProblems = [];
if (TURN_URLS.length && (!TURN_USERNAME || !TURN_CREDENTIAL)) {
  turnProblems.push(
    `TURN_URLS 已配置，但缺少 ${!TURN_USERNAME ? "TURN_USERNAME" : ""}${!TURN_USERNAME && !TURN_CREDENTIAL ? " 和 " : ""}${!TURN_CREDENTIAL ? "TURN_CREDENTIAL" : ""}。\n` +
    "         缺凭据的 TURN 会被**丢弃**（不下发）。这不是小事：浏览器遇到\n" +
    "         turn: 地址却没有凭据时，`new RTCPeerConnection()` 会直接抛\n" +
    "         InvalidAccessError —— 不是「尝试后回退」，是整个通话都起不来，\n" +
    "         而且报错信息完全不提配置问题。实测踩过：只填 TURN_URLS 不填凭据，\n" +
    "         点通话按钮毫无反应。"
  );
}
if ((TURN_USERNAME || TURN_CREDENTIAL) && !TURN_URLS.length) {
  turnProblems.push(
    "配置了 TURN 凭据，但没有 TURN_URLS —— 这些凭据会被忽略。\n" +
    "         请补上形如 TURN_URLS=turn:your-host:3478?transport=udp,turn:your-host:3478?transport=tcp"
  );
}
if (turnProblems.length) {
  console.warn("\n[config] TURN 配置看起来不完整：\n" + turnProblems.map((p) => "         - " + p).join("\n") + "\n");
} else if (TURN_URLS.length && TURN_USERNAME && TURN_CREDENTIAL) {
  /* 配置齐了 —— 也要明确说一句「跨网络可用」。
     否则用户看到一堆 config 日志里没有 TURN 字样，会以为没生效。 */
  const udpOnly = TURN_URLS.every((u) => /transport=udp/.test(u));
  console.log(
    "[config] ICE：STUN + TURN 已下发（" + TURN_URLS.join(", ") + "）\n" +
    "         跨网络通话可用（前提是这些地址真的可达、凭据有效）"
  );
  if (udpOnly) {
    /* ⚠️ 只配 UDP 是很常见的坑：4G / 企业网 / 部分公共 Wi-Fi 会封 UDP，
       于是 TURN 连不上 —— 表现正是「局域网内通话正常，到外面就一直连不上」。
       加一条 TCP 的 TURN_URLS 就能救回来，成本极低。 */
    console.warn(
      "[config] ⚠️ TURN 只配了 UDP。\n" +
      "         4G / 企业网 / 部分公共 Wi-Fi 会封 UDP，那些网络下 TURN 会失效 ——\n" +
      "         症状就是「局域网内通话正常，到外面一直连不上」。\n" +
      "         建议补一条 TCP：TURN_URLS=turn:your-host:3478?transport=udp,turn:your-host:3478?transport=tcp"
    );
  }
} else if (IS_PROD) {
  console.warn(
    "\n[config] ICE：只有 STUN，没有可用的 TURN。\n" +
    "         ⚠️ 局域网内通话正常，但**跨网络（4G / 不同运营商 / 企业网）会一直连不上**。\n" +
    "         这正是「局域网能打、外面打不通」的典型原因。\n" +
    "         请配置 TURN（自建 coturn 或云厂商服务），见 README 的「跨运营商通话」。\n"
  );
}

/* ---------- TURN 连通性自检 ----------
 *
 * 为什么值得做：「配了 TURN 但端口没开 / 地址写错」是一个**完全静默**的故障 ——
 * 浏览器会尝试连接、失败、回退到直连，界面上一点提示都没有。
 * 等到用户报「通话连不上」时，已经分不清是配置问题还是网络问题了。
 * 这里在启动后就把答案写进日志。
 *
 * 判据用 STUN Binding 请求（UDP）：能收到带 magic cookie 的响应，
 * 就说明「这个地址上确实有活着的 STUN/TURN 服务」。
 * 它证明不了凭据是对的（那要发 Allocate 并处理 401 挑战），
 * 但足以排掉「地址写错 / 端口没开 / 防火墙挡了」这三类最常见的问题。
 *
 * 刻意**不阻塞监听**：网络探测有超时，绝不能让它拖慢服务启动。
 */
function parseTurnHostPort(url) {
  /* turn:host:3478?transport=udp / turns:host:5349 */
  const m = /^(turns?):([^:?]+):(\d+)/i.exec(String(url).trim());
  if (!m) return null;
  return { scheme: m[1].toLowerCase(), host: m[2], port: Number.parseInt(m[3], 10) };
}

function probeTurn(url, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const target = parseTurnHostPort(url);
    if (!target) return resolve({ url, ok: false, reason: "地址格式无法解析" });

    const socket = require("dgram").createSocket("udp4");
    const txId = crypto.randomBytes(12);
    const req = Buffer.alloc(20);
    req.writeUInt16BE(0x0001, 0);          // Binding Request
    req.writeUInt16BE(0, 2);
    req.writeUInt32BE(0x2112a442, 4);
    txId.copy(req, 8);

    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      resolve(result);
    };
    const timer = setTimeout(() => finish({ url, ok: false, reason: `${timeoutMs}ms 内无响应（端口未开放或被防火墙挡住）` }), timeoutMs);

    socket.on("message", (msg) => {
      /* 响应必须是 STUN 且 magic cookie 对得上，避免把别的 UDP 服务当成功 */
      const ok = msg.length >= 20 && msg.readUInt32BE(4) === 0x2112a442;
      finish({ url, ok, reason: ok ? "" : "收到响应但不是 STUN（这个端口上跑的是别的服务）" });
    });
    socket.on("error", (err) => finish({ url, ok: false, reason: err.code || err.message }));
    socket.send(req, target.port, target.host, (err) => {
      if (err) finish({ url, ok: false, reason: err.code || err.message });
    });
  });
}

/** 启动后调用（不 await 也不会阻塞监听） */
async function checkTurnReachability() {
  if (!TURN_URLS.length) return;
  const results = await Promise.all(TURN_URLS.map((u) => probeTurn(u)));
  const bad = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`[config] TURN 自检 ${r.ok ? "✓ 可达" : "✗ 不可达"}  ${r.url}${r.ok ? "" : "  —— " + r.reason}`);
  }
  if (bad.length) {
    console.warn(
      "[config] ⚠️ 有 TURN 地址不可达。浏览器拿到不可达的 TURN 会**静默回退**，\n" +
      "         界面上看不出任何异常，只是通话连不上。请核对地址与端口放行情况。"
    );
  }
}

/* 生产环境必须显式配置的密钥 */
const TOKEN_SECRET = unquote(process.env.TOKEN_SECRET) || "";
if (IS_PROD && (!TOKEN_SECRET || TOKEN_SECRET.length < 32 || TOKEN_SECRET.includes("change-this"))) {
  console.error(
    "\n[config] 生产环境必须配置 TOKEN_SECRET（至少 32 字符的随机字符串）。\n" +
    "         生成方式：node -e \"console.log(require('crypto').randomBytes(48).toString('base64url'))\"\n" +
    "         然后写入 .env 的 TOKEN_SECRET=...\n"
  );
  process.exit(1);
}

const CONFIG = {
  ROOT,
  NODE_ENV,
  IS_PROD,
  HTTP_PORT,
  HOST,
  WS_PATH,
  DB_PATH,
  RELAY_DB_PATH,

  /* 留空则按请求 Host 动态推导 ws(s):// 地址，换服务器无需改配置 */
  PUBLIC_URL: unquote(process.env.PUBLIC_URL) || "",
  CORS_ORIGIN,
  TRUST_PROXY,

  TOKEN_SECRET: TOKEN_SECRET || "habitat-dev-only-secret-not-for-production",
  TOKEN_TTL_MS: num(process.env.TOKEN_TTL_MS, 30 * 24 * 60 * 60 * 1000), // 30 天
  WS_TICKET_TTL_MS: num(process.env.WS_TICKET_TTL_MS, 60 * 1000),       // WS 一次性票据 60 秒

  MAX_MESSAGE_BYTES: num(process.env.MAX_MESSAGE_BYTES, 256 * 1024), // 单条密文消息上限

  /* 文件分片：单个分片的**密文 base64**上限。
     客户端按 FILE_CHUNK_BYTES(128KB 原文 → 约 175KB base64) 切片，
     这里留到 192KB 是为了容纳信封开销，同时仍远低于 ws 的 maxPayload(512KB)。 */
  MAX_FILE_CHUNK_BYTES: num(process.env.MAX_FILE_CHUNK_BYTES, 192 * 1024),
  /* 分片限流：按「分片数」限而不是按条数，避免一个稍大的文件就把窗口打满。
     400 片 × 128KB ≈ 50MB / 10 秒，局域网内绰绰有余，
     又能挡住「无限刷分片」把内存打爆。 */
  FILE_BURST_LIMIT: num(process.env.FILE_BURST_LIMIT, 400),
  FILE_WINDOW_MS: num(process.env.FILE_WINDOW_MS, 10_000),
  RATE_LIMIT_MS: num(process.env.RATE_LIMIT_MS, 200),                // 普通消息最小发送间隔
  SIGNAL_BURST_LIMIT: num(process.env.SIGNAL_BURST_LIMIT, 120),      // 信令 10 秒窗口内上限（防刷，不误伤）
  SIGNAL_WINDOW_MS: num(process.env.SIGNAL_WINDOW_MS, 10_000),
  /* 头像以 base64 随 JSON 上传，base64 比原始字节膨胀约 33%。
     前端已把头像压到 128px/JPEG，1mb 有充足余量；
     沿用 64kb 会直接把正常头像判为 413。 */
  MAX_JSON_BYTES: unquote(process.env.MAX_JSON_BYTES) || "1mb",

  OFFLINE_QUEUE_LIMIT: num(process.env.OFFLINE_QUEUE_LIMIT, 100),               // 每用户离线暂存条数
  OFFLINE_QUEUE_TTL_MS: num(process.env.OFFLINE_QUEUE_TTL_MS, 24 * 60 * 60 * 1000),
  OFFLINE_QUEUE_TOTAL_LIMIT: num(process.env.OFFLINE_QUEUE_TOTAL_LIMIT, 5000),  // 全局暂存上限，防内存打爆

  CLEANUP_INTERVAL_MS: num(process.env.CLEANUP_INTERVAL_MS, 60_000),
  HEARTBEAT_TIMEOUT_MS: num(process.env.HEARTBEAT_TIMEOUT_MS, 90_000),

  ICE_SERVERS: buildIceServers(),
  /* 启动后跑一次 TURN 连通性自检（不阻塞监听） */
  checkTurnReachability,
  ALLOW_REGISTER: bool(process.env.ALLOW_REGISTER, true),

  /* ---------- HTTPS ----------
     为什么必须有：WebCrypto 的 crypto.subtle 只在**安全上下文**下可用。
     浏览器把安全上下文限定为 https:// 或 localhost ——
     用局域网 IP 走 http://（例如 http://10.16.89.12:3101）时，
     crypto.subtle 是 undefined，而本应用的端到端加密完全依赖它。
     症状极具迷惑性：页面能开、好友显示在线、消息也能发出去（明文草稿已渲染），
     但控制台报 `Cannot read properties of undefined (reading 'generateKey')`，
     对方永远收不到 —— 因为加密这一步根本没跑起来。

     用法：在 .env 里设 TLS_CERT / TLS_KEY 指向证书与私钥，
     服务端会自动从 http 切到 https（WebSocket 同步升级为 wss）。
     留空则维持 http，仅适用于 localhost 开发。 */
  TLS_CERT: unquote(process.env.TLS_CERT) || "",
  TLS_KEY: unquote(process.env.TLS_KEY) || "",
};

/* 证书与私钥必须成对提供，只给一个多半是配置写漏了 —— 明确报错好过静默降级成 http，
   因为静默降级会让加密功能在局域网下失效，而症状要过很久才暴露。 */
CONFIG.TLS_ENABLED = Boolean(CONFIG.TLS_CERT && CONFIG.TLS_KEY);

/* HSTS 有效期（秒）。
   作用：浏览器一旦在 https 上见过这个响应头，之后访问同一主机就会**直接发起 https**，
   不再先走一次 http 再被 302 弹过来 —— 那次多余的往返在手机上最容易被感知成
   「点了地址半天没反应」。每次成功访问都会刷新有效期，所以默认一天足够，
   又不会像一年那样在以后想改用 http 时把自己锁死。
   设为 0 可关闭（例如需要用 http 抓包调试时）。 */
CONFIG.HSTS_MAX_AGE = num(process.env.HSTS_MAX_AGE, 86400);
if ((CONFIG.TLS_CERT && !CONFIG.TLS_KEY) || (!CONFIG.TLS_CERT && CONFIG.TLS_KEY)) {
  console.error(
    "\n[config] TLS_CERT 与 TLS_KEY 必须同时配置（只配了一个）。\n" +
    "         生成自签证书：npm run gen:cert\n"
  );
  process.exit(1);
}

module.exports = CONFIG;

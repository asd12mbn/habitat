const http = require("http");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

/* ---------- .env 加载（支持引号、注释、export 前缀、\r\n） ---------- */
(function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  let content;
  try {
    content = fs.readFileSync(envPath, "utf8");
  } catch {
    return; // 没有 .env 时依赖系统环境变量（如 pm2 / Docker）
  }
  const unquote = (v) => {
    let s = String(v).trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
    return s;
  };
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, "").trim();
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const value = unquote(line.slice(eq + 1));
    /* 只填充「尚未设置」的键。
       这样 .env 适合本地开发（无需手动 export），而在生产环境中
       pm2 / Docker / systemd 注入的真实环境变量拥有更高优先级，
       不会被仓库里那份用于开发的 .env 覆盖。 */
    if (process.env[key] === undefined) process.env[key] = value;
  }
})();

const CONFIG = require("./src/config");
const store = require("./src/store");
const { createRelayServer } = require("./src/relay");

const app = express();
app.set("trust proxy", CONFIG.TRUST_PROXY); // 位于 nginx 之后时取真实客户端 IP
app.disable("x-powered-by");

/* ========== 安全响应头（内联 SVG / data: 图标需要放宽 CSP） ========== */
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'", "'unsafe-inline'"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "img-src": ["'self'", "data:", "blob:"],
        "media-src": ["'self'", "data:", "blob:"],
        "connect-src": ["'self'", "ws:", "wss:"],
        "font-src": ["'self'", "data:"],
        "object-src": ["'none'"],
        "base-uri": ["'self'"],
        "form-action": ["'self'"],
        "frame-ancestors": ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: CONFIG.IS_PROD ? { maxAge: 15552000, includeSubDomains: true } : false,
    referrerPolicy: { policy: "no-referrer" },
  })
);

/* ========== CORS：默认同源，可通过 CORS_ORIGIN 显式放行 ========== */
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && CONFIG.CORS_ORIGIN.includes(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Vary", "Origin");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: CONFIG.MAX_JSON_BYTES }));

/* ========== 请求日志（生产只记录错误与慢请求，避免刷爆磁盘） ========== */
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on("finish", () => {
    const ms = Date.now() - startedAt;
    const isStatic = /\.(css|js|json|svg|png|ico|webp|woff2?)$/.test(req.path);
    if (CONFIG.IS_PROD && res.statusCode < 400 && isStatic) return;
    if (CONFIG.IS_PROD && res.statusCode < 400 && ms < 1000) return;
    console.log(`[http] ${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
  });
  next();
});

/* ========== 静态资源 ========== */
app.use(
  express.static(path.join(__dirname, "public"), {
    etag: true,
    maxAge: CONFIG.IS_PROD ? "1h" : 0,
    setHeaders: (res, filePath) => {
      // HTML 不缓存，保证前端更新后立刻生效
      if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
    },
  })
);

/* ========== 鉴权 ========== */
function authMiddleware(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = store.authByToken(token);
  if (!user) return res.status(401).json({ error: "登录状态已失效，请重新登录" });
  req.user = user;
  req.token = token;
  next();
}

/* ========== 限流：登录/注册防爆破 ========== */
const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 40,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "尝试过于频繁，请稍后再试" },
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "请求过于频繁，请稍后再试" },
});

/* ========== WS 地址推导：优先 PUBLIC_URL，否则按当前请求 Host 动态生成 ========== */
function resolveWsUrl(req) {
  if (CONFIG.PUBLIC_URL) return CONFIG.PUBLIC_URL;
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const isSecure = forwardedProto ? forwardedProto === "https" : req.secure;
  const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${CONFIG.HTTP_PORT}`;
  return `${isSecure ? "wss" : "ws"}://${host}${CONFIG.WS_PATH}`;
}

/* ==============================
   REST API
   ============================== */

/* --- 注册 --- */
app.post("/api/auth/register", authLimiter, (req, res) => {
  if (!CONFIG.ALLOW_REGISTER) return res.status(403).json({ error: "当前服务器已关闭注册" });

  const { username, password, displayName } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    return res.status(400).json({ error: "用户名和密码不能为空" });
  }
  const name = username.trim();
  if (!/^[A-Za-z0-9_.-]{2,32}$/.test(name)) {
    return res.status(400).json({ error: "用户名需为 2-32 位字母、数字、下划线、点或短横线" });
  }
  if (password.length < 6) return res.status(400).json({ error: "密码至少 6 位" });
  if (password.length > 128) return res.status(400).json({ error: "密码过长" });

  const result = store.register(name, password, (displayName || "").toString().trim().slice(0, 32));
  if (!result.ok) return res.status(409).json({ error: result.reason });

  /* 注册后直接签发令牌：省掉前端「注册成功再登录一次」的往返。
     密码刚由用户提供且已通过校验，这里不必再走一遍 bcrypt 比对。 */
  const session = store.login(name, password);
  if (!session.ok) {
    // 理论上不会发生；真出现则仅返回用户信息，让前端回退到手动登录
    return res.status(201).json({ user: result.user, wsUrl: resolveWsUrl(req), iceServers: CONFIG.ICE_SERVERS });
  }
  res.status(201).json({
    token: session.token,
    user: session.user,
    wsUrl: resolveWsUrl(req),
    iceServers: CONFIG.ICE_SERVERS,
  });
});

/* --- 登录 --- */
app.post("/api/auth/login", authLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "请填写用户名和密码" });
  }
  const result = store.login(username.trim(), password);
  if (!result.ok) return res.status(401).json({ error: result.reason });
  res.json({ token: result.token, user: result.user, wsUrl: resolveWsUrl(req), iceServers: CONFIG.ICE_SERVERS });
});

/* --- 退出登录：吊销当前 token --- */
app.post("/api/auth/logout", authMiddleware, (req, res) => {
  store.logout(req.token);
  res.json({ ok: true });
});

/* --- 当前用户 --- */
app.get("/api/me", authMiddleware, (req, res) => {
  res.json({ user: store.getUser(req.user.id), wsUrl: resolveWsUrl(req), iceServers: CONFIG.ICE_SERVERS });
});

/* --- 更新资料（昵称 / 签名 / 头像色） --- */
app.patch("/api/me", apiLimiter, authMiddleware, (req, res) => {
  const { displayName, bio, avatarColor } = req.body || {};
  if (displayName !== undefined && (typeof displayName !== "string" || !displayName.trim())) {
    return res.status(400).json({ error: "昵称不能为空" });
  }
  const result = store.updateProfile(req.user.id, { displayName, bio, avatarColor });
  if (!result.ok) return res.status(400).json({ error: result.reason });
  res.json({ user: result.user });
});

/* --- 上传头像（data URL，限制体积，避免塞爆数据库） --- */
app.post("/api/me/avatar", apiLimiter, authMiddleware, (req, res) => {
  const { avatar } = req.body || {};
  if (typeof avatar !== "string") return res.status(400).json({ error: "头像数据格式不正确" });
  if (avatar.length > 400_000) return res.status(413).json({ error: "头像图片过大，请换一张更小的" });
  if (avatar && !/^data:image\/(png|jpe?g|webp|gif);base64,/.test(avatar)) {
    return res.status(400).json({ error: "仅支持 PNG / JPG / WebP / GIF 图片" });
  }
  res.json({ user: store.setAvatar(req.user.id, avatar) });
});

/* --- 修改密码 --- */
app.post("/api/me/password", authLimiter, authMiddleware, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (typeof oldPassword !== "string" || typeof newPassword !== "string") {
    return res.status(400).json({ error: "请填写原密码与新密码" });
  }
  if (newPassword.length < 6) return res.status(400).json({ error: "新密码至少 6 位" });
  const result = store.changePassword(req.user.id, oldPassword, newPassword);
  if (!result.ok) return res.status(400).json({ error: result.reason });
  res.json({ ok: true, message: "密码已更新，请重新登录" });
});

/* --- 用户列表（带关键字与分页上限） --- */
app.get("/api/users", apiLimiter, authMiddleware, (req, res) => {
  const q = String(req.query.q || "").toLowerCase().slice(0, 64);
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 200, 1), 500);
  const onlineIds = new Set(store.getOnlineUserIds());

  const users = store
    .getUserList()
    .filter((u) => u.id !== req.user.id)
    .filter((u) => !q || u.username.toLowerCase().includes(q) || (u.displayName || "").toLowerCase().includes(q))
    .slice(0, limit)
    .map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatar: u.avatar,
      bio: u.bio || "",
      avatarColor: u.avatarColor || "",
      online: onlineIds.has(u.id),
    }));

  res.json({ users, total: users.length });
});

/* --- 申请 WS 一次性票据（避免长期 token 出现在 URL / 日志） --- */
app.post("/api/ws-ticket", apiLimiter, authMiddleware, (req, res) => {
  res.json({ ticket: issueWsTicket(req.user.id), expiresIn: CONFIG.WS_TICKET_TTL_MS });
});

/* --- 健康检查 --- */
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", ...store.debug() });
});

/* --- 存活探针（供负载均衡/监控使用，极轻量） --- */
app.get("/healthz", (_req, res) => res.type("text/plain").send("ok"));

/* --- 前端路由兜底：非 /api 的未知路径回落到首页 --- */
app.get(/^\/(?!api\/|healthz).*/, (req, res, next) => {
  if (req.path.includes(".")) return next();
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

/* --- 404 / 统一错误处理 --- */
app.use((req, res) => res.status(404).json({ error: "接口不存在" }));
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "请求体过大" });
  if (err instanceof SyntaxError) return res.status(400).json({ error: "请求格式错误" });
  console.error("[error]", err?.stack || err);
  res.status(500).json({ error: "服务器内部错误" });
});

/* ========== 启动 ========== */

const server = http.createServer(app);
const { wss, issueTicket: issueWsTicket } = createRelayServer(server);

server.listen(CONFIG.HTTP_PORT, CONFIG.HOST, () => {
  console.log("═══════════════════════════════════════");
  console.log("  栖息地 · 私密通讯中转服务");
  console.log(`  环境 : ${CONFIG.NODE_ENV}`);
  console.log(`  监听 : http://${CONFIG.HOST}:${CONFIG.HTTP_PORT}`);
  console.log(`  WS   : ${CONFIG.PUBLIC_URL || `(按请求 Host 自动推导) ${CONFIG.WS_PATH}`}`);
  console.log(`  数据 : ${CONFIG.DB_PATH}`);
  console.log("═══════════════════════════════════════");
});

/* ========== 优雅退出 ========== */
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[server] 收到 ${signal}，正在优雅关闭...`);

  const forceExit = setTimeout(() => {
    console.warn("[server] 关闭超时，强制退出");
    process.exit(1);
  }, 10_000);
  forceExit.unref?.();

  for (const ws of wss.clients) {
    try { ws.close(1001, "server shutting down"); } catch { /* ignore */ }
  }
  wss.close(() => {
    server.close(() => {
      try { store.db.close(); } catch { /* ignore */ }
      clearTimeout(forceExit);
      console.log("[server] 已安全退出");
      process.exit(0);
    });
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM")); // pm2 / docker stop
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => console.error("[unhandledRejection]", reason));
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err?.stack || err);
  shutdown("uncaughtException");
});

module.exports = { app, server, wss };

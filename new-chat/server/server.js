const http = require("http");
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

/* 加载 .env 环境变量 */
try {
  const envContent = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
  envContent.trim().split("\n").forEach((line) => {
    const [key, ...rest] = line.split("=");
    if (key && !process.env[key]) process.env[key] = rest.join("=");
  });
} catch {}

const CONFIG = require("./src/config");
const store = require("./src/store");
const { createRelayServer } = require("./src/relay");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

/* ========== 请求日志 ========== */
app.use((req, _res, next) => {
  console.log(`[http] ${req.method} ${req.path}`);
  next();
});

/* ========== CORS（开发用） ========== */
app.use((_req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (_req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

/* ========== 身份验证中间件 ========== */
function authMiddleware(req, res, next) {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  const user = store.authByToken(token);
  if (!user) return res.status(401).json({ error: "Unauthorized" });
  req.user = user;
  next();
}

/* ==============================
   REST API
   ============================== */

const WS_BASE = CONFIG.PUBLIC_URL;

/* --- 注册 --- */
app.post("/api/auth/register", (req, res) => {
  const { username, password, displayName } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "用户名和密码不能空" });
  }
  if (username.length < 2 || password.length < 4) {
    return res.status(400).json({ error: "用户名至少 2 字符，密码至少 4 字符" });
  }
  const result = store.register(username, password, displayName);
  if (!result.ok) return res.status(409).json({ error: result.reason });
  res.status(201).json({ user: result.user, wsUrl: WS_BASE });
});

/* --- 登录 --- */
app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body || {};
  const result = store.login(username, password);
  if (!result.ok) return res.status(401).json({ error: result.reason });
  res.json({ token: result.token, user: result.user, wsUrl: WS_BASE });
});

/* --- 获取当前用户 --- */
app.get("/api/me", authMiddleware, (req, res) => {
  const user = store.getUser(req.user.id);
  res.json({ user });
});

/* --- 好友/用户列表 --- */
app.get("/api/users", authMiddleware, (req, res) => {
  const q = (req.query.q || "").toLowerCase();
  const users = store.getUserList().filter((u) => {
    if (u.id === req.user.id) return false;
    return !q || u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q);
  });
  const onlineIds = store.getOnlineUserIds();
  res.json({ users: users.map((u) => ({ ...u, online: onlineIds.includes(u.id) })) });
});

/* --- 健康检查 --- */
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", ...store.debug() });
});

/* ========== 启动 ========== */

const server = http.createServer(app);
const wss = createRelayServer(server);

server.listen(CONFIG.HTTP_PORT, CONFIG.HOST, () => {
  const displayHost = CONFIG.HOST === "0.0.0.0" ? "localhost" : CONFIG.HOST;
  console.log("═══════════════════════════════════════");
  console.log("  栖息地 · 私密通讯中转服务");
  console.log(`  HTTP : http://${displayHost}:${CONFIG.HTTP_PORT}`);
  console.log(`  WS   : ws://${displayHost}:${CONFIG.HTTP_PORT}${CONFIG.WS_PATH}`);
  console.log("═══════════════════════════════════════");
});

/* 优雅退出 */
process.on("SIGINT", () => {
  console.log("\n[server] 正在关闭...");
  wss.close(() => {
    server.close(() => process.exit(0));
  });
});
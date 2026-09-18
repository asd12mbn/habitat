const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const CONFIG = require("./config");

/* 确保数据库目录存在（首次部署时目录可能不存在） */
fs.mkdirSync(path.dirname(CONFIG.DB_PATH), { recursive: true });

const db = new Database(CONFIG.DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    displayName TEXT,
    avatar TEXT,
    bio TEXT,
    avatarColor TEXT,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    lastSeenAt INTEGER,
    expiresAt INTEGER,
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_userId ON sessions(userId);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiresAt ON sessions(expiresAt);
`);

/* ---------- 轻量迁移：为老库补齐新增列 ---------- */
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn("users", "bio", "TEXT");
ensureColumn("users", "avatarColor", "TEXT");
ensureColumn("users", "updatedAt", "INTEGER");
ensureColumn("sessions", "lastSeenAt", "INTEGER");
ensureColumn("sessions", "expiresAt", "INTEGER");

const uuid = () => crypto.randomUUID();
const isBcryptHash = (value) => typeof value === "string" && /^\$2[aby]?\$\d{2}\$/.test(value);

const BCRYPT_ROUNDS = 10;

/* 用户自选的在线状态。注意它与「连接是否在线」是两件事：
   连接在线是客观事实（决定消息能不能实时送达），
   自选状态是意愿（决定别人看到我是什么样）。
   两者必须分开存 —— 早期版本把它们合成一个 online 布尔，
   结果「离开 / 隐身」这种状态根本无处安放，切了也传不出去。 */
const SELF_STATUSES = new Set(["online", "away", "invisible"]);

class Store {
  constructor() {
    this.online = new Map(); // userId -> { ws, lastSeen, device }
    this.statuses = new Map(); // userId -> "online" | "away" | "invisible"
  }

  /* ---------- 用户 ---------- */

  register(username, password, displayName) {
    const existing = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
    if (existing) return { ok: false, reason: "用户名已存在" };

    const id = uuid();
    const name = displayName || username;
    const avatar = name[0];
    const createdAt = Date.now();
    const hash = bcrypt.hashSync(password, BCRYPT_ROUNDS);

    db.prepare(
      "INSERT INTO users (id, username, password, displayName, avatar, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(id, username, hash, name, avatar, createdAt, createdAt);

    return { ok: true, user: this.getUser(id) };
  }

  login(username, password) {
    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
    if (!user) return { ok: false, reason: "用户名或密码错误" };

    /* 兼容历史明文密码：校验通过后自动升级为 bcrypt 哈希 */
    let ok = false;
    if (isBcryptHash(user.password)) {
      ok = bcrypt.compareSync(password, user.password);
    } else {
      ok = user.password === password;
      if (ok) {
        db.prepare("UPDATE users SET password = ?, updatedAt = ? WHERE id = ?").run(
          bcrypt.hashSync(password, BCRYPT_ROUNDS), Date.now(), user.id
        );
      }
    }
    if (!ok) return { ok: false, reason: "用户名或密码错误" };

    const token = uuid();
    const now = Date.now();
    db.prepare(
      "INSERT INTO sessions (token, userId, createdAt, lastSeenAt, expiresAt) VALUES (?, ?, ?, ?, ?)"
    ).run(token, user.id, now, now, now + CONFIG.TOKEN_TTL_MS);

    return { ok: true, token, user: this.getUser(user.id) };
  }

  authByToken(token) {
    if (!token || typeof token !== "string") return null;
    const session = db.prepare("SELECT userId, expiresAt FROM sessions WHERE token = ?").get(token);
    if (!session) return null;
    if (session.expiresAt && session.expiresAt < Date.now()) {
      db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
      return null;
    }
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(session.userId);
    if (!user) return null;
    // 静默续期：活跃会话自动延长有效期
    db.prepare("UPDATE sessions SET lastSeenAt = ? WHERE token = ?").run(Date.now(), token);
    return user;
  }

  logout(token) {
    if (!token) return false;
    return db.prepare("DELETE FROM sessions WHERE token = ?").run(token).changes > 0;
  }

  getUser(id) {
    const u = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!u) return null;
    return { id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar, bio: u.bio || "", avatarColor: u.avatarColor || "" };
  }

  /** 对外暴露的用户资料（不含密码），供 /api/users 使用 */
  getUserList() {
    return db.prepare("SELECT id, username, displayName, avatar, bio, avatarColor FROM users").all();
  }

  /** 更新资料：昵称 / 签名 / 头像色值，服务端持久化以便多设备一致 */
  updateProfile(id, { displayName, bio, avatarColor }) {
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!user) return { ok: false, reason: "用户不存在" };

    const name = (displayName ?? user.displayName ?? user.username).trim() || user.username;
    const nextBio = bio === undefined ? user.bio || "" : String(bio).slice(0, 200);
    const nextColor = avatarColor === undefined ? user.avatarColor || "" : String(avatarColor).slice(0, 32);

    db.prepare("UPDATE users SET displayName = ?, avatar = ?, bio = ?, avatarColor = ?, updatedAt = ? WHERE id = ?")
      .run(name, name[0], nextBio, nextColor, Date.now(), id);

    return { ok: true, user: this.getUser(id) };
  }

  /** 修改密码：需校验旧密码，成功后吊销该用户全部会话 */
  changePassword(id, oldPassword, newPassword) {
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!user) return { ok: false, reason: "用户不存在" };

    const ok = isBcryptHash(user.password)
      ? bcrypt.compareSync(oldPassword, user.password)
      : user.password === oldPassword;
    if (!ok) return { ok: false, reason: "原密码不正确" };

    db.prepare("UPDATE users SET password = ?, updatedAt = ? WHERE id = ?").run(
      bcrypt.hashSync(newPassword, BCRYPT_ROUNDS), Date.now(), id
    );
    db.prepare("DELETE FROM sessions WHERE userId = ?").run(id);
    return { ok: true };
  }

  setAvatar(id, avatar) {
    const value = String(avatar || "").slice(0, 512);
    db.prepare("UPDATE users SET avatar = ?, updatedAt = ? WHERE id = ?").run(value, Date.now(), id);
    return this.getUser(id);
  }

  /* ---------- 在线状态（内存，进程重启后由客户端重连恢复） ---------- */

  setOnline(userId, ws, device = "desktop") {
    this.online.set(userId, { ws, lastSeen: Date.now(), device });
    /* 已有状态就沿用（同一账号多端登录时，后登录的一端不该把前一端
       选的「离开」冲掉）；没有才落到默认值「在线」。 */
    if (!this.statuses.has(userId)) this.statuses.set(userId, "online");
  }

  setOffline(userId) {
    this.online.delete(userId);
    /* 离线必须把状态一起清掉。
       否则用户隐身下线再上线，服务端还记着上次的 invisible，
       新人 hello 时会拿到一个「人不在、状态却是隐身」的脏数据。 */
    this.statuses.delete(userId);
  }

  isOnline(userId) {
    return this.online.has(userId);
  }

  getOnlineUserIds() {
    return [...this.online.keys()];
  }

  /* ---------- 自选状态 ---------- */

  /** 校验并设置自选状态，非法值一律拒绝（避免前端被塞进任意字符串后渲染异常） */
  setStatus(userId, status) {
    if (!SELF_STATUSES.has(status)) return false;
    this.statuses.set(userId, status);
    return true;
  }

  /** 读取时带上「是否真的连着」：没连上就一律 offline，
      免得前端拿到一个 online 却收不到消息。 */
  getStatus(userId) {
    if (!this.online.has(userId)) return "offline";
    return this.statuses.get(userId) || "online";
  }

  /** hello 时一次性下发给新上线的人，避免它要等对方下次切换才知道状态 */
  getStatusMap() {
    const map = {};
    for (const [userId, status] of this.statuses) {
      if (this.online.has(userId)) map[userId] = status;
    }
    return map;
  }

  /* ---------- 清理 ---------- */

  cleanExpiredSessions() {
    return db.prepare("DELETE FROM sessions WHERE expiresAt IS NOT NULL AND expiresAt < ?").run(Date.now()).changes;
  }

  /* ---------- 调试 / 健康检查 ---------- */

  debug() {
    const usersCount = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
    const sessionsCount = db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c;
    return {
      env: CONFIG.NODE_ENV,
      dbPath: CONFIG.DB_PATH,
      users: usersCount,
      sessions: sessionsCount,
      online: this.online.size,
      onlineUsers: [...this.online.keys()].map((id) => this.getUser(id)?.username).filter(Boolean),
      uptimeSec: Math.round(process.uptime()),
    };
  }
}

module.exports = new Store();
module.exports.db = db;

const crypto = require("crypto");
const path = require("path");
const Database = require("better-sqlite3");
const CONFIG = require("./config");

const DB_PATH = path.join("D:", "habitat-data", "habitat.db");
const db = new Database(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    displayName TEXT,
    avatar TEXT,
    createdAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    FOREIGN KEY(userId) REFERENCES users(id)
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_userId ON sessions(userId);
`);

const uuid = () => crypto.randomUUID();

class Store {
  /* ---------- 用户 ---------- */

  register(username, password, displayName) {
    const existing = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
    if (existing) return { ok: false, reason: "用户名已存在" };

    const id = uuid();
    const avatar = displayName ? displayName[0] : username[0];
    const createdAt = Date.now();

    db.prepare(
      "INSERT INTO users (id, username, password, displayName, avatar, createdAt) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(id, username, password, displayName || username, avatar, createdAt);

    return { ok: true, user: { id, username, displayName: displayName || username, avatar } };
  }

  login(username, password) {
    const user = db.prepare("SELECT * FROM users WHERE username = ? AND password = ?").get(username, password);
    if (!user) return { ok: false, reason: "用户名或密码错误" };

    const token = uuid();
    const createdAt = Date.now();
    db.prepare("INSERT INTO sessions (token, userId, createdAt) VALUES (?, ?, ?)").run(token, user.id, createdAt);

    return { ok: true, token, user: { id: user.id, username: user.username, displayName: user.displayName, avatar: user.avatar } };
  }

  authByToken(token) {
    const session = db.prepare("SELECT userId FROM sessions WHERE token = ?").get(token);
    if (!session) return null;
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(session.userId);
    return user || null;
  }

  getUser(id) {
    const u = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    return u ? { id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar } : null;
  }

  getUserList() {
    return db.prepare("SELECT id, username, displayName, avatar FROM users").all();
  }

  /* ---------- 在线状态（内存，重启恢复即可） ---------- */

  constructor() {
    this.online = new Map(); // userId -> { ws, lastSeen, device }
  }

  setOnline(userId, ws, device = "desktop") {
    this.online.set(userId, { ws, lastSeen: Date.now(), device });
  }

  setOffline(userId) {
    this.online.delete(userId);
  }

  isOnline(userId) {
    return this.online.has(userId);
  }

  getOnlineUserIds() {
    return [...this.online.keys()];
  }

  /* ---------- 清理 ---------- */

  cleanExpiredSessions(ttlMs) {
    const now = Date.now();
    const cutoff = now - ttlMs;
    db.prepare("DELETE FROM sessions WHERE createdAt < ?").run(cutoff);
  }

  /* ---------- 调试 ---------- */

  debug() {
    const usersCount = db.prepare("SELECT COUNT(*) as c FROM users").get().c;
    const sessionsCount = db.prepare("SELECT COUNT(*) as c FROM sessions").get().c;
    return {
      users: usersCount,
      sessions: sessionsCount,
      online: this.online.size,
      onlineUsers: [...this.online.keys()].map((id) => this.getUser(id)?.username),
    };
  }
}

module.exports = new Store();
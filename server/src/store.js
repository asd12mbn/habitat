const crypto = require("crypto");
const uuid = () => crypto.randomUUID();

class Store {
  constructor() {
    this.users = new Map();       // userId -> { id, username, password, displayName, avatar, createdAt }
    this.sessions = new Map();    // token -> { userId, createdAt }
    this.online = new Map();      // userId -> { ws, lastSeen, device }
  }

  /* ---------- 用户 ---------- */

  register(username, password, displayName) {
    if ([...this.users.values()].some((u) => u.username === username)) {
      return { ok: false, reason: "用户名已存在" };
    }
    const user = {
      id: uuid(),
      username,
      password,           // ⚠️ 生产环境请用 bcrypt
      displayName: displayName || username,
      avatar: displayName ? displayName[0] : username[0],
      createdAt: Date.now(),
    };
    this.users.set(user.id, user);
    return { ok: true, user: { id: user.id, username: user.username, displayName: user.displayName, avatar: user.avatar } };
  }

  login(username, password) {
    const user = [...this.users.values()].find((u) => u.username === username && u.password === password);
    if (!user) return { ok: false, reason: "用户名或密码错误" };
    const token = uuid();
    this.sessions.set(token, { userId: user.id, createdAt: Date.now() });
    return { ok: true, token, user: { id: user.id, username: user.username, displayName: user.displayName, avatar: user.avatar } };
  }

  authByToken(token) {
    const session = this.sessions.get(token);
    if (!session) return null;
    const user = this.users.get(session.userId);
    return user || null;
  }

  getUser(id) {
    const u = this.users.get(id);
    return u ? { id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar } : null;
  }

  getUserList() {
    return [...this.users.values()].map((u) => ({
      id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar,
    }));
  }

  /* ---------- 在线状态 ---------- */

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
    for (const [token, session] of this.sessions) {
      if (now - session.createdAt > ttlMs) this.sessions.delete(token);
    }
  }

  /* ---------- 调试 ---------- */

  debug() {
    return {
      users: this.users.size,
      sessions: this.sessions.size,
      online: this.online.size,
      onlineUsers: [...this.online.keys()].map((id) => this.getUser(id)?.username),
      offlineQueued: this.offlineQueuedDebug?.() || undefined,
    };
  }
}

module.exports = new Store();
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const CONFIG = require("./config");

/* 确保数据库目录存在（首次部署时目录可能不存在） */
fs.mkdirSync(path.dirname(CONFIG.DB_PATH), { recursive: true });
fs.mkdirSync(path.dirname(CONFIG.RELAY_DB_PATH), { recursive: true });

/* ---------- 老库自动搬迁（#13′） ----------
 * 数据分区把主库从 data/habitat.db 挪到了 data/db/app.db。
 * 如果不搬，老部署升级后应用会对着一个**空的新库**启动 ——
 * 表现就是「所有账号和好友都不见了」，而文件其实还躺在原地。
 * 这里做一次性搬迁：新路径不存在、老文件存在 → 移过去（同盘 rename 是瞬时的）。
 *
 * 用 rename 而不是 copy：省一倍空间，也不会出现「两份数据各写各的」。
 * 失败则回退到老路径继续跑，绝不因为搬迁把服务卡死。 */
const LEGACY_DB_PATH = path.join(CONFIG.ROOT, "data", "habitat.db");
/* ⚠️ 只在用**默认路径**时才迁移。
   显式指定了 DB_PATH（测试临时库、或部署到数据盘）说明调用方清楚自己要哪个
   文件 —— 这时去「搬老库」等于把真实数据挪到测试路径上。
   这个坑真踩过：测试时传了 DB_PATH=./data/test-xxx.db，结果启动瞬间把
   data/habitat.db 改名成了 test-xxx.db。 */
const USING_DEFAULT_DB_PATH = !process.env.DB_PATH;
if (USING_DEFAULT_DB_PATH && !fs.existsSync(CONFIG.DB_PATH) && fs.existsSync(LEGACY_DB_PATH)) {
  try {
    fs.renameSync(LEGACY_DB_PATH, CONFIG.DB_PATH);
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(LEGACY_DB_PATH + suffix)) fs.renameSync(LEGACY_DB_PATH + suffix, CONFIG.DB_PATH + suffix);
    }
    console.log(`[store] 已把老库迁移到 ${path.relative(CONFIG.ROOT, CONFIG.DB_PATH)}`);
  } catch (err) {
    console.error(`[store] 老库迁移失败（${err.message}），继续使用原路径`);
  }
}

/* 回退到老路径**只在「用默认路径 + 搬迁失败」这一种情况下**成立。
   早期写法是无条件回退：只要 CONFIG.DB_PATH 不存在就用 LEGACY_DB_PATH ——
   于是传了 DB_PATH=./data/test-xxx.db 时（文件当然还不存在），
   应用会悄悄去写真实的 habitat.db，测试数据全进了正式库。 */
const ACTIVE_DB_PATH = fs.existsSync(CONFIG.DB_PATH)
  ? CONFIG.DB_PATH
  : (USING_DEFAULT_DB_PATH && fs.existsSync(LEGACY_DB_PATH) ? LEGACY_DB_PATH : CONFIG.DB_PATH);
const db = new Database(ACTIVE_DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

/* ---------- 挂载聊天库（#13′） ----------
 * 待投递的密文信封单独一个库，与账号 / 会话 / 好友关系分开。
 * ATTACH 之后跨库查询照常写，只是表名要带库前缀：relay.offline_messages。
 * 挂载失败不致命 —— 离线队列会退回纯内存模式（旧行为）。 */
let RELAY_ATTACHED = false;
try {
  /* SQLite 在 Windows 上对反斜杠路径不友好，统一成正斜杠 */
  const relayPath = path.resolve(CONFIG.RELAY_DB_PATH).replace(/\\/g, "/").replace(/'/g, "''");
  db.exec(`ATTACH DATABASE '${relayPath}' AS relay`);
  RELAY_ATTACHED = true;
} catch (err) {
  console.error(`[store] 挂载聊天库失败（${err.message}），离线消息将退回内存模式`);
}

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

  /* ---------- 好友关系（#12 #13） ----------
   * 一对用户**只存一条记录**：a 恒为字典序较小的那个 id。
   * 好处是「A 加了 B」与「B 加了 A」天然只会有一条，
   * 不必担心双向插入写出两份、或者两边状态对不上。
   *   status      'pending' 待对方接受 | 'accepted' 已成为好友
   *   requestedBy 谁发起的 —— 决定这条待处理请求该展示给谁
   */
  CREATE TABLE IF NOT EXISTS friendships (
    a TEXT NOT NULL,
    b TEXT NOT NULL,
    status TEXT NOT NULL,
    requestedBy TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER,
    PRIMARY KEY (a, b)
  );
  CREATE INDEX IF NOT EXISTS idx_friend_status ON friendships(status);
`);

/* 聊天库的表：待投递的密文信封。
   挂载失败时跳过 —— 那种情况下离线队列退回纯内存模式（旧行为）。 */
if (RELAY_ATTACHED) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS relay.offline_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId TEXT NOT NULL,
      envelope TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
    /* ⚠️ CREATE INDEX 只能限定**索引名**的库前缀，不能限定表名 ——
       写成 ON relay.offline_messages(...) 会报 near ".": syntax error。
       正确写法是 CREATE INDEX relay.xxx ON offline_messages(...)。
       （注意：这段注释在模板字符串里，不能出现反引号，否则会把模板截断。） */
    CREATE INDEX IF NOT EXISTS relay.idx_offline_user ON offline_messages(userId);
    CREATE INDEX IF NOT EXISTS relay.idx_offline_ts ON offline_messages(ts);
  `);
}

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
ensureColumn("users", "code", "TEXT");
ensureColumn("sessions", "lastSeenAt", "INTEGER");
ensureColumn("sessions", "expiresAt", "INTEGER");

/* ---------- Web Push 订阅 ----------
 * 每条订阅 = 一个浏览器实例（endpoint 唯一）。同一个人可能手机、电脑都订阅，
 * 所以是一对多。
 *
 * 为什么 keys 存成 JSON 文本：它是 { p256dh, auth } 两个 base64 字符串，
 * 拆成两列没有额外好处，反而多一处要同步。
 * endpoint 做主键 —— 推送服务端就是用它标识设备的，重复订阅必然同值。
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subs (
    endpoint TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    keys TEXT NOT NULL,
    createdAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_push_user ON push_subs(userId);

  /* 通用键值设置表。目前只用来放 VAPID 密钥 ——
     它必须**跨重启稳定**：换一次密钥，所有已订阅的浏览器都会失效，
     而且推送服务端只会静默拒收，用户完全看不出原因。 */
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

/* ---------- 好友码（#12） ----------
 * 每人一个**唯一、短、可分享**的号码，用来加好友。
 *
 * 为什么不直接用 id：id 是 UUID（36 位），让人手打或口头转述都不现实。
 * 为什么不用 username：它是用户自己起的，隐私感完全不同 ——
 *   号码可以随手给别人，用户名往往等于半个身份。
 *
 * 字母表去掉了 0/O/1/I/L 这些容易看错的字符，避免手抄出错。
 * 唯一性由 UNIQUE 索引兜底：先建索引（SQLite 允许多个 NULL 并存），
 * 再补号码，撞号时 UPDATE 会抛错，换一个重试即可。
 */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function randomCode(len = 8) {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_code ON users(code)");

/* 给老账号补号码 —— 升级后不能让已有用户没有号码可用 */
{
  const missing = db.prepare("SELECT id FROM users WHERE code IS NULL OR code = ''").all();
  if (missing.length) {
    const upd = db.prepare("UPDATE users SET code = ? WHERE id = ?");
    const tx = db.transaction((rows) => {
      for (const row of rows) {
        for (let attempt = 0; attempt < 12; attempt += 1) {
          try {
            upd.run(randomCode(), row.id);
            break;
          } catch { /* 撞号就换一个 */ }
        }
      }
    });
    tx(missing);
    console.log(`[store] 已为 ${missing.length} 个老账号补发好友码`);
  }
}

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

    /* 好友码唯一性靠 UNIQUE 索引兜底：撞号时 INSERT 抛错，换一个重试。
       只在「确实撞在 code 上」时重试 —— 别的冲突（比如并发注册同名）
       重试多少次都没用，直接抛出去。 */
    for (let attempt = 0; ; attempt += 1) {
      try {
        db.prepare(
          "INSERT INTO users (id, username, password, displayName, avatar, code, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        ).run(id, username, hash, name, avatar, randomCode(), createdAt, createdAt);
        break;
      } catch (err) {
        if (attempt >= 11 || !/users\.code/.test(err.message || "")) throw err;
      }
    }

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
    return { id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar, bio: u.bio || "", avatarColor: u.avatarColor || "", code: u.code || "" };
  }

  /** 对外暴露的用户资料（不含密码），供 /api/users 使用 */
  getUserList() {
    return db.prepare("SELECT id, username, displayName, avatar, bio, avatarColor, code FROM users").all();
  }

  /** 更新资料：昵称 / 签名 / 头像色值，服务端持久化以便多设备一致 */
  updateProfile(id, { displayName, bio, avatarColor }) {
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!user) return { ok: false, reason: "用户不存在" };

    const name = (displayName ?? user.displayName ?? user.username).trim() || user.username;
    const nextBio = bio === undefined ? user.bio || "" : String(bio).slice(0, 200);
    const nextColor = avatarColor === undefined ? user.avatarColor || "" : String(avatarColor).slice(0, 32);
    /* ⚠️ 不能无条件写 `name[0]` —— 那会把用户辛苦上传的**自定义头像**
       覆盖成新昵称的首字。实测路径：传了头像 → 再改一次昵称 → 头像变回汉字。
       `data:image/` 开头的是上传的图片，必须原样保留；
       只有「头像是纯文本」（注册时的名字首字）时才跟着新昵称一起更新。 */
    const nextAvatar = /^data:image\//.test(user.avatar || "") ? user.avatar : (name[0] || user.avatar);

    db.prepare("UPDATE users SET displayName = ?, avatar = ?, bio = ?, avatarColor = ?, updatedAt = ? WHERE id = ?")
      .run(name, nextAvatar, nextBio, nextColor, Date.now(), id);

    return { ok: true, user: this.getUser(id) };
  }

  /** 修改密码：需校验旧密码，成功后吊销该用户全部会话 */
  /**
   * 改用户名（#2）。
   *
   * 用户名同时是「登录账号」和「别人看到的 @ 名」，所以：
   *   · 限字符集 —— 它会被用在客户端的会话索引、@ 展示等地方，
   *     放开任意字符只会制造麻烦（空格、@、emoji）
   *   · 必须查重（UNIQUE 索引兜底并发，但先查一次能给友好提示）
   *
   * 登录态不受影响：token 是独立的会话记录，不绑定用户名。
   */
  changeUsername(id, next) {
    const name = String(next || "").trim();
    if (!/^[A-Za-z0-9_-]{2,20}$/.test(name)) {
      return { ok: false, reason: "用户名只能是 2-20 位字母、数字、下划线或短横线" };
    }
    const me = db.prepare("SELECT username FROM users WHERE id = ?").get(id);
    if (!me) return { ok: false, reason: "用户不存在" };
    if (me.username === name) return { ok: true };

    const taken = db.prepare("SELECT id FROM users WHERE username = ? COLLATE NOCASE").get(name);
    if (taken) return { ok: false, reason: "这个用户名已经被占用了" };

    try {
      db.prepare("UPDATE users SET username = ?, updatedAt = ? WHERE id = ?").run(name, Date.now(), id);
    } catch {
      /* UNIQUE 索引兜底：并发下两个请求可能同时通过上面的查重 */
      return { ok: false, reason: "这个用户名已经被占用了" };
    }
    return { ok: true };
  }

  /* ---------- Web Push：订阅与设置 ---------- */

  /** 保存/更新一条推送订阅（同一 endpoint 重复提交就覆盖，换账号也覆盖） */
  savePushSub(userId, sub) {
    if (!userId || !sub?.endpoint) return false;
    db.prepare(`
      INSERT INTO push_subs (endpoint, userId, keys, createdAt) VALUES (?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET userId = excluded.userId, keys = excluded.keys
    `).run(sub.endpoint, userId, JSON.stringify(sub.keys || {}), Date.now());
    return true;
  }

  deletePushSub(endpoint) {
    if (!endpoint) return 0;
    return db.prepare("DELETE FROM push_subs WHERE endpoint = ?").run(endpoint).changes;
  }

  /** 某个用户的全部订阅（他可能同时有手机和电脑） */
  getPushSubs(userId) {
    return db
      .prepare("SELECT endpoint, keys FROM push_subs WHERE userId = ?")
      .all(userId)
      .map((row) => ({ endpoint: row.endpoint, keys: JSON.parse(row.keys || "{}") }))
      /* 缺 p256dh / auth 的订阅根本推不出去，早点滤掉省得每次都白跑一次加密 */
      .filter((s) => s.keys && s.keys.p256dh && s.keys.auth);
  }

  getSetting(key) {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key);
    return row ? row.value : null;
  }

  setSetting(key, value) {
    db.prepare(`
      INSERT INTO app_settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, String(value));
  }

  changePassword(id, oldPassword, newPassword) {    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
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
    /* ⚠️ 这里**绝不能截断**。历史上写的是 `.slice(0, 512)`，而头像是一整条
       data URL（`data:image/jpeg;base64,...`，几万字符）—— 512 字节只够存下
       前缀和被腰斩的 base64，是一条**永远解不开的坏图**。

       它的危害不是「存不下」而是「存了一份毒数据」：上传那一刻前端用的是
       本机 localStorage 里的完整图，界面上完全正常；可**下次刷新页面**时
       `hydrateProfileFromServer` 会拿服务端返回的这条坏数据去覆盖本机的完整
       头像，`<img src="...">` 解码失败，浏览器就把 `alt="头像"` 显示出来 ——
       用户看到的正是「上传完是好的，一刷新就变成『头像』两个字」。
       长度上限在校验层（server.js 的 400_000）统一把关，这里只存不裁。 */
    const value = String(avatar || "");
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

  /* ---------- 好友关系（#12 #13） ---------- */

  /** 归一化一对用户：a 恒为字典序较小者 —— 保证一对人只有一条关系记录 */
  _pair(x, y) {
    return x < y ? [x, y] : [y, x];
  }

  /**
   * 按**好友码或用户名**精确查找一个人（加好友用）。
   *
   * 为什么必须精确匹配：这是「主动去找某个人」的场景，用户手里有对方的
   * 号码或用户名。模糊匹配在这里只会让结果不可预期，而且会变成一种
   * 「遍历全站用户」的入口 —— 正是要避免的事。
   * 需要模糊查找时走 searchUsers（有长度门槛和数量上限）。
   */
  findByCodeOrUsername(meId, query) {
    const q = String(query || "").trim();
    if (!q) return null;
    return db.prepare(
      `SELECT id, username, displayName, avatar, bio, avatarColor, code FROM users
       WHERE id != ? AND (code = ? COLLATE NOCASE OR username = ? COLLATE NOCASE)`
    ).get(meId, q.toUpperCase(), q) || null;
  }

  /**
   * 模糊搜索 —— 只给「你可能想找的人」，**绝不返回全表**。
   *
   * 刻意加了两道闸：
   *   1. 查询串至少 2 个字符。一个字符的查询会把大半个用户表捞出来，
   *      那和「返回所有人」没有区别。
   *   2. 结果硬上限（默认 10）。即使查询串很短也不会一次吐出一屏人。
   * 「输入 → 看有没有匹配」这个交互仍然好用，但拿不到用户名单。
   */
  searchUsers(meId, query, limit = 10) {
    const q = String(query || "").trim();
    if (q.length < 2) return [];
    const like = `%${q.replace(/[%_]/g, "")}%`;
    return db.prepare(
      `SELECT id, username, displayName, avatar, bio, avatarColor, code FROM users
       WHERE id != ? AND (username LIKE ? COLLATE NOCASE OR displayName LIKE ? COLLATE NOCASE OR code LIKE ? COLLATE NOCASE)
       ORDER BY username LIMIT ?`
    ).all(meId, like, like, like, Math.min(Math.max(limit, 1), 20));
  }

  /** 两个人之间的关系：'none' | 'pending_out' | 'pending_in' | 'accepted' */
  getRelation(meId, otherId) {
    const [a, b] = this._pair(meId, otherId);
    const row = db.prepare("SELECT status, requestedBy FROM friendships WHERE a = ? AND b = ?").get(a, b);
    if (!row) return "none";
    if (row.status === "accepted") return "accepted";
    return row.requestedBy === meId ? "pending_out" : "pending_in";
  }

  /** 发起好友请求。返回 { ok, status } —— status 是操作后的关系状态。 */
  requestFriend(meId, targetId) {
    if (!targetId || meId === targetId) return { ok: false, reason: "不能添加自己" };
    const target = db.prepare("SELECT id FROM users WHERE id = ?").get(targetId);
    if (!target) return { ok: false, reason: "找不到这个用户" };

    const [a, b] = this._pair(meId, targetId);
    const existing = db.prepare("SELECT status, requestedBy FROM friendships WHERE a = ? AND b = ?").get(a, b);
    const now = Date.now();

    if (existing) {
      if (existing.status === "accepted") return { ok: false, reason: "你们已经是好友了" };
      if (existing.requestedBy === meId) return { ok: false, reason: "请求已发出，等待对方确认" };
      /* 对方先发过请求 → 我这一下等于「接受」，直接成为好友 */
      db.prepare("UPDATE friendships SET status = 'accepted', updatedAt = ? WHERE a = ? AND b = ?").run(now, a, b);
      return { ok: true, status: "accepted" };
    }

    db.prepare("INSERT INTO friendships (a, b, status, requestedBy, createdAt, updatedAt) VALUES (?, ?, 'pending', ?, ?, ?)")
      .run(a, b, meId, now, now);
    return { ok: true, status: "pending_out" };
  }

  /** 接受 / 拒绝收到的请求 */
  respondFriendRequest(meId, requesterId, accept) {
    const [a, b] = this._pair(meId, requesterId);
    const row = db.prepare("SELECT status, requestedBy FROM friendships WHERE a = ? AND b = ?").get(a, b);
    if (!row || row.status !== "pending" || row.requestedBy === meId) {
      return { ok: false, reason: "没有待处理的请求" };
    }
    if (accept) {
      db.prepare("UPDATE friendships SET status = 'accepted', updatedAt = ? WHERE a = ? AND b = ?").run(Date.now(), a, b);
      return { ok: true, status: "accepted" };
    }
    db.prepare("DELETE FROM friendships WHERE a = ? AND b = ?").run(a, b);
    return { ok: true, status: "none" };
  }

  /** 我的好友 id 列表（只含已接受的） */
  getFriendIds(meId) {
    return db.prepare(
      "SELECT CASE WHEN a = ? THEN b ELSE a END AS fid FROM friendships WHERE status = 'accepted' AND (a = ? OR b = ?)"
    ).all(meId, meId, meId).map((r) => r.fid);
  }

  /** 我收到的待处理请求（带发起人资料） */
  getIncomingRequests(meId) {
    return db.prepare(
      `SELECT u.id, u.username, u.displayName, u.avatar, u.bio, u.avatarColor, u.code, f.createdAt
       FROM friendships f
       JOIN users u ON u.id = f.requestedBy
       WHERE f.status = 'pending' AND f.requestedBy != ? AND (f.a = ? OR f.b = ?)
       ORDER BY f.createdAt DESC`
    ).all(meId, meId, meId);
  }

  /** 我发出去、还没被接受的请求 */
  getOutgoingRequests(meId) {
    return db.prepare(
      "SELECT CASE WHEN a = ? THEN b ELSE a END AS fid FROM friendships WHERE status = 'pending' AND requestedBy = ?"
    ).all(meId, meId).map((r) => r.fid);
  }

  /** 删除好友（只有一条记录，删一次即双向解除） */
  removeFriend(meId, otherId) {
    const [a, b] = this._pair(meId, otherId);
    return { ok: db.prepare("DELETE FROM friendships WHERE a = ? AND b = ?").run(a, b).changes > 0 };
  }

  /* ---------- 离线队列持久化（#13′ 聊天数据独立成库） ---------- */

  /**
   * 落库一条待投递的密文信封。存的就是**服务端解不开的密文**，
   * 与内存里那份完全一致。返回 false 表示聊天库没挂上（退化为纯内存）。
   */
  persistOffline(userId, envelope, ts) {
    if (!RELAY_ATTACHED) return false;
    try {
      db.prepare("INSERT INTO relay.offline_messages (userId, envelope, ts) VALUES (?, ?, ?)")
        .run(userId, JSON.stringify(envelope), ts);
      return true;
    } catch (err) {
      console.error("[store] 离线消息落库失败：", err.message);
      return false;
    }
  }

  /** 启动时把所有待投递的信封读回来（按写入顺序） */
  loadAllOffline() {
    if (!RELAY_ATTACHED) return [];
    try {
      return db.prepare("SELECT userId, envelope, ts FROM relay.offline_messages ORDER BY id").all()
        .map((r) => {
          try { return { userId: r.userId, envelope: JSON.parse(r.envelope), ts: r.ts }; }
          catch { return null; }
        })
        .filter(Boolean);
    } catch (err) {
      console.error("[store] 读取离线消息失败：", err.message);
      return [];
    }
  }

  /** 清掉某个用户的全部待投递消息（投递成功后调用） */
  clearOffline(userId) {
    if (!RELAY_ATTACHED) return 0;
    return db.prepare("DELETE FROM relay.offline_messages WHERE userId = ?").run(userId).changes;
  }

  /** 丢掉某个用户最旧的 N 条（超过单用户上限时用） */
  dropOldestOffline(userId, count = 1) {
    if (!RELAY_ATTACHED) return 0;
    return db.prepare(
      "DELETE FROM relay.offline_messages WHERE id IN (SELECT id FROM relay.offline_messages WHERE userId = ? ORDER BY id LIMIT ?)"
    ).run(userId, count).changes;
  }

  /** 过期清理（TTL 之外的信封不再保留） */
  pruneOffline(ttlMs) {
    if (!RELAY_ATTACHED) return 0;
    return db.prepare("DELETE FROM relay.offline_messages WHERE ts < ?").run(Date.now() - ttlMs).changes;
  }

  /** 待投递总数（全局上限保护用） */
  countOffline() {
    if (!RELAY_ATTACHED) return 0;
    return db.prepare("SELECT COUNT(*) AS c FROM relay.offline_messages").get().c;
  }

  /* ---------- 调试 / 健康检查 ---------- */

  debug() {
    const usersCount = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
    const sessionsCount = db.prepare("SELECT COUNT(*) AS c FROM sessions").get().c;
    return {
      env: CONFIG.NODE_ENV,
      dbPath: CONFIG.DB_PATH,
      relayDbPath: CONFIG.RELAY_DB_PATH,
      relayDbAttached: RELAY_ATTACHED,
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

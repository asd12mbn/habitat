-- ─────────────────────────────────────────────────────────────
-- 栖息地 · 数据库结构（SQLite）
--
-- ⚠️ 这份文件是 src/store.js 建表语句的**镜像**，不是独立的真相来源。
--    服务启动时会自己 CREATE TABLE IF NOT EXISTS，所以**部署并不需要先跑这个文件**。
--    它的用途是：
--      1. 让人一眼看清库里有什么（不必去读 JS）；
--      2. 手工排障 / 迁移到别的库时有个参照；
--      3. 用 sqlite3 直接建库做实验。
--    改动 store.js 的建表语句时，请同步改这里 —— verify-deploy-consistency.js
--    会比对两边，不一致就报红。
--
-- 这个库里**只有账号和会话**，没有消息。
-- 消息是端到端加密后经 WebSocket 中转的，服务端不留存、也解不开。
-- 所以库非常小（正常使用下几百 KB），备份成本极低。
-- ─────────────────────────────────────────────────────────────

PRAGMA journal_mode = WAL;      -- 读写并发；会产生 -wal / -shm 两个附属文件
PRAGMA foreign_keys = ON;       -- 删用户时级联删会话

-- ---------- 用户 ----------
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,   -- UUID
  username    TEXT UNIQUE NOT NULL,
  password    TEXT NOT NULL,      -- bcrypt 哈希（历史明文密码在首次登录时自动升级）
  displayName TEXT,
  avatar      TEXT,               -- 单字或 base64 图片
  bio         TEXT,               -- 个性签名，≤200 字
  avatarColor TEXT,               -- 头像底色
  createdAt   INTEGER NOT NULL,   -- 毫秒时间戳
  updatedAt   INTEGER
);

-- ---------- 会话（登录令牌） ----------
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,    -- UUID，即客户端持有的登录凭据
  userId     TEXT NOT NULL,
  createdAt  INTEGER NOT NULL,
  lastSeenAt INTEGER,             -- 每次鉴权刷新
  expiresAt  INTEGER,             -- 过期即删；登录时按 TOKEN_TTL_MS 计算
  FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_userId    ON sessions(userId);
CREATE INDEX IF NOT EXISTS idx_sessions_expiresAt ON sessions(expiresAt);

-- ─────────────────────────────────────────────────────────────
-- 关于「轻量迁移」
--
-- store.js 里还有一段 ensureColumn()：启动时用 PRAGMA table_info 检查列是否存在，
-- 缺了就 ALTER TABLE ADD COLUMN 补上（bio / avatarColor / updatedAt /
-- lastSeenAt / expiresAt 五列）。
--
-- 上面这份 schema 已经是补完之后的最终形态，所以新库跑一遍 ensureColumn
-- 不会有任何动作。它的存在只为老库平滑升级 —— 部署时无需关心。
-- ─────────────────────────────────────────────────────────────

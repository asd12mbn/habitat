const CONFIG = {
  HTTP_PORT: 3000,
  WS_PATH: "/relay",
  TOKEN_SECRET: "habitat-relay-dev-secret-change-me",
  TOKEN_TTL_MS: 24 * 60 * 60 * 1000, // 24 小时
  MAX_MESSAGE_BYTES: 256 * 1024,      // 单条消息最大 256KB
  RATE_LIMIT_MS: 200,                 // 每个连接发送间隔
  CLEANUP_INTERVAL_MS: 60_000,        // 清理离线超时连接
};

module.exports = CONFIG;
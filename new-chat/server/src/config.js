const WS_PATH = "/relay";

const CONFIG = {
  HTTP_PORT: parseInt(process.env.PORT) || 3000,
  HOST: process.env.HOST || "0.0.0.0",
  WS_PATH,
  PUBLIC_URL: process.env.PUBLIC_URL || process.env.WS_URL || "ws://172.24.12.208:3000/relay",
  TOKEN_SECRET: process.env.TOKEN_SECRET || "change-me-in-production",
  TOKEN_TTL_MS: 24 * 60 * 60 * 1000,
  MAX_MESSAGE_BYTES: 256 * 1024,
  RATE_LIMIT_MS: 200,
  CLEANUP_INTERVAL_MS: 60_000,
};

module.exports = CONFIG;

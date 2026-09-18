/**
 * pm2 进程配置 · 栖息地中转服务
 *
 * 用法：
 *   pm2 start ecosystem.config.js --env production
 *   pm2 save && pm2 startup      # 开机自启
 *
 * 敏感配置（TOKEN_SECRET 等）一律不写在这里，而是放在服务器上的 .env 文件里，
 * 或由 pm2 的 --env 注入。配置文件中硬编码密钥会被提交进版本库，
 * 是这个项目早期版本的真实问题。
 */
module.exports = {
  apps: [
    {
      name: "habitat-relay",
      script: "server.js",
      cwd: __dirname,
      /* 必须为 1：在线用户表与 WebSocket 连接都驻留在单进程内存中，
         多实例会导致消息投递到没有该连接的进程上。如需横向扩展，
         需先引入 Redis 做跨进程广播。 */
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "512M",
      /* 优雅退出：server.js 监听 SIGINT/SIGTERM 后会关闭 WS 连接与 SQLite */
      kill_timeout: 10000,
      wait_ready: false,
      env: {
        NODE_ENV: "production",
        HOST: "0.0.0.0",
        /* 与 .env 保持一致（本项目统一 3101）。
           nginx 反代到这里，对外仍是 80/443，改动只需同步 nginx.conf。 */
        PORT: 3101,
        /* 位于 nginx 之后 → 1 层反向代理，便于限流识别真实 IP */
        TRUST_PROXY: 1,
      },
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      out_file: "logs/out.log",
      error_file: "logs/err.log",
      merge_logs: true,
      time: true,
    },
  ],
};

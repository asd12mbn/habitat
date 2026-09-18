/**
 * pm2 进程配置 · 栖息地中转服务
 *
 * 用法（本文件会被部署脚本放到应用根目录）：
 *   pm2 start ecosystem.config.js --env production
 *   pm2 save && pm2 startup systemd -u root --hp /root    # 开机自启
 *
 * 敏感配置（TOKEN_SECRET 等）一律不写在这里，而是放在服务器上的 .env。
 * 硬编码密钥会被提交进版本库 —— 这是这个项目早期版本的真实问题。
 */
module.exports = {
  apps: [
    {
      name: "habitat-relay",
      script: "server.js",
      cwd: __dirname,

      /* 必须为 1。
         在线用户表和 WebSocket 连接都驻留在单进程内存里，
         多实例会让消息投递到「没有这条连接」的那个进程上 ——
         表现是随机丢消息，且极难复现。
         要横向扩展，得先引入 Redis 做跨进程广播。 */
      instances: 1,
      exec_mode: "fork",

      autorestart: true,
      watch: false,
      max_memory_restart: "512M",

      /* 优雅退出：server.js 收到 SIGINT/SIGTERM 后会关闭 WS 连接并落盘 SQLite。
         给 10 秒，别让 pm2 直接 SIGKILL。 */
      kill_timeout: 10000,
      wait_ready: false,

      env: {
        NODE_ENV: "production",
        HOST: "0.0.0.0",

        /* ⚠️ 这个端口必须和 .env 的 PORT、config/nginx.conf 的 proxy_pass 一致。
           三者不一致的典型症状是 nginx 502，而服务本身是好的。
           注意 .env 的加载规则是「只补空缺」，所以**这里注入的值优先级更高**，
           会盖掉 .env 里的同名项 —— 改了这里就得同步改 .env，否则你以为改的是 .env。 */
        PORT: 3101,

        /* 位于 nginx 之后 → 1 层反向代理，让限流能识别真实客户端 IP。
           切勿写 true：那会让客户端伪造 X-Forwarded-For 绕过 IP 限流。 */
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

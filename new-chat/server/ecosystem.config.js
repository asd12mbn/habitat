module.exports = {
  apps: [
    {
      name: "habitat-relay",
      script: "server.js",
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "512M",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOST: "0.0.0.0",
        PUBLIC_URL: "ws://YOUR_SERVER_IP:3000/relay",
        TOKEN_SECRET: "change-this-to-a-strong-secret",
      },
      env_development: {
        NODE_ENV: "development",
        PORT: 3000,
        HOST: "0.0.0.0",
        PUBLIC_URL: "ws://localhost:3000/relay",
        TOKEN_SECRET: "habitat-relay-dev-secret-change-me",
      },
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      out_file: "logs/out.log",
      error_file: "logs/err.log",
      merge_logs: true,
    },
  ],
};

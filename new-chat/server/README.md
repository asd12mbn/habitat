# 栖息地 · 私密通讯中转服务

端到端加密的私密聊天与通话应用。服务端**只做密文中转**，全程无法读取消息内容。

前端已内置桌面端三列 / 平板双列 / 手机单列页面栈三套自适应布局，同一份代码在电脑和手机上都能正常使用。

---

## 目录

- [架构速览](#架构速览)
- [本地开发](#本地开发)
- [部署到阿里云 ECS](#部署到阿里云-ecs)
- [配置项说明](#配置项说明)
- [跨运营商通话（TURN）](#跨运营商通话turn)
- [接口一览](#接口一览)
- [测试](#测试)
- [常见故障排查](#常见故障排查)

---

## 架构速览

```
浏览器 A ──┐                        ┌── 浏览器 B
           │  WSS /relay（密文）     │
           └────►  Node.js 中转 ◄────┘
                    │
                    ├─ SQLite：账号 + 密文离线队列
                    └─ WebRTC 信令：call-offer / answer / ice / end
```

**加密模型**

| 环节 | 做法 |
| --- | --- |
| 消息内容 | 前端 ECDH P-256 协商密钥 → AES-GCM 加密，服务端只见 `{ct, iv}` |
| 密码存储 | bcrypt 加盐哈希（历史明文密码在首次登录成功时自动升级） |
| 登录令牌 | HMAC 签名，服务端可吊销；WebSocket 支持一次性票据 |
| 离线消息 | 仅暂存密文信封，24 小时后过期 |

**服务端不掌握的东西**：消息明文、通话内容、私钥。

---

## 本地开发

```bash
cd new-chat/server
npm install
cp .env.example .env      # 首次；TOKEN_SECRET 随便填，开发环境不校验强度
npm run dev               # 默认 http://localhost:3000
```

浏览器打开 `http://localhost:3000`，注册两个账号（可用两个浏览器或无痕窗口），
互相发消息即可看到实时投递；点通话按钮可验证 WebRTC 信令。

> 局域网内让手机访问：把电脑防火墙的 3000 端口放行，
> 手机浏览器打开 `http://<电脑局域网IP>:3000`。前端会自动按当前域名推导 WebSocket 地址，无需改配置。

### 目录结构

```
new-chat/server/
├─ server.js              入口：.env 加载、路由、优雅退出
├─ src/
│  ├─ config.js           全部配置集中在此（含环境变量解析）
│  ├─ store.js            SQLite：用户、会话、离线队列（bcrypt + 轻量迁移）
│  └─ relay.js            WebSocket 中转、限流、心跳、信令转发
├─ public/                前端（部署即由此目录提供）
│  ├─ index.html
│  ├─ app.js              主逻辑（含三态响应式页面栈）
│  ├─ styles.css
│  └─ relay-client.js     WebSocket 客户端（同源自动发现地址）
├─ test-relay.js          服务端端到端测试（48 项，跑完自动清理测试账号）
├─ verify-frontend.js     前端运行时校验（jsdom，11 项）
├─ verify-layout.js       三态响应式布局回归（6 个视口，33 项）
├─ verify-login-flow.js   登录流程与过场动画校验（26 项）
├─ verify-info-toggle.js  详情面板开关行为校验（12 项）
├─ verify-lan.js          局域网连通性校验（10 项）
├─ check-firewall.js      防火墙自检（读实际规则 + 真实连接测试）
├─ allow-firewall.bat     一键添加 Node 放行规则（需管理员运行）
├─ cleanup-test-users.js  清理库里残留的测试账号
├─ ecosystem.config.js    pm2 配置
├─ deploy.sh              阿里云一键部署
└─ nginx.conf.example     nginx 反代模板（含 WebSocket 升级头）
```

---

## 部署到阿里云 ECS

### 1. 准备服务器

在阿里云控制台创建 ECS 实例，推荐配置：

| 项目 | 建议 |
| --- | --- |
| 系统 | Alibaba Cloud Linux 3 / Ubuntu 22.04 |
| 规格 | 1 核 2G 起（`better-sqlite3` 编译需要约 1G 内存，1 核 1G 可能失败） |
| 带宽 | 1 Mbps 起；通话走 P2P，不占服务器带宽 |
| 磁盘 | 40G 起；数据盘可选，用于挂载数据库 |

**安全组放行规则：**

| 端口 | 用途 | 是否必须 |
| --- | --- | --- |
| 22 | SSH | 必须 |
| 80 | HTTP（证书校验 + 跳转） | 必须 |
| 443 | HTTPS / WSS | 必须 |
| 3000 | 直连试运行 | 仅调试期，套上 nginx 后请关闭 |

### 2. 上传代码

```bash
# 本地执行：把 server 目录传到服务器
scp -r new-chat/server root@<你的公网IP>:/root/habitat-server
```

### 3. 一键部署

```bash
ssh root@<你的公网IP>
cd /root/habitat-server
sudo bash deploy.sh
```

脚本会自动完成：安装 Node.js 20 → 同步代码到 `/opt/habitat-relay` → 编译生产依赖 →
生成带随机 `TOKEN_SECRET` 的 `.env` → pm2 启动并设置开机自启 → 健康检查。

脚本是**幂等**的，重复执行只会更新代码并重载服务，不会重复安装或覆盖你的 `.env`。

部署完成后可直接访问 `http://<公网IP>:3000` 验证。

### 4. 配置域名与 HTTPS（强烈建议）

**为什么必须上 HTTPS**：浏览器只在安全上下文中开放麦克风、摄像头和屏幕共享。
用 `http://` 访问时通话功能会被浏览器直接拒绝。

```bash
# 安装 nginx 与 certbot
sudo apt install -y nginx certbot python3-certbot-nginx   # Ubuntu
# sudo dnf install -y nginx certbot python3-certbot-nginx # Alibaba Cloud Linux

# 套用反代模板（务必替换 your-domain.com）
sudo cp /opt/habitat-relay/nginx.conf.example /etc/nginx/conf.d/habitat.conf
sudo sed -i 's/your-domain.com/你的域名/g' /etc/nginx/conf.d/habitat.conf

# 先注释掉 443 那段（证书还没签发会启动失败），只留 80 做校验
sudo nginx -t && sudo systemctl reload nginx

# 签证书（certbot 会自动改写 nginx 配置并加上跳转）
sudo certbot --nginx -d 你的域名
```

完成后访问 `https://你的域名`。前端会自动推导 `wss://` 地址，无需修改任何配置。

最后回到阿里云控制台，**删除 3000 端口的安全组规则**，只保留 80 / 443。

### 5. 日常运维

```bash
pm2 status                  # 查看状态
pm2 logs habitat-relay      # 实时日志
pm2 restart habitat-relay   # 重启
pm2 monit                   # 资源监控
```

**备份数据库**（含全部账号与密文离线消息）：

```bash
# 建议加进 crontab 每天凌晨执行
sqlite3 /opt/habitat-relay/data/habitat.db ".backup '/root/backup/habitat-$(date +%F).db'"
```

---

## 配置项说明

全部配置集中在 `src/config.js`，通过 `.env` 覆盖。常用项：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` 时强制校验 `TOKEN_SECRET` 强度 |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `TOKEN_SECRET` | — | **生产必改**。生成：`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `PUBLIC_URL` | 空 | 留空 = 按请求 Host 自动推导（推荐）。用了 CDN / 端口映射时才手动填 |
| `DB_PATH` | `data/habitat.db` | SQLite 位置。阿里云建议指向数据盘，如 `/data/habitat/habitat.db` |
| `TRUST_PROXY` | `1` | 反向代理层数。nginx 单层填 `1`，直连填 `0`。**不要填 `true`** |
| `CORS_ORIGIN` | 空 | 留空 = 仅同源。前后端不同域时填前端地址，逗号分隔 |
| `ALLOW_REGISTER` | `true` | 设为 `false` 可关闭新用户注册 |
| `ICE_SERVERS` | Google STUN | STUN 列表，逗号分隔 |
| `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` | 空 | 跨运营商通话所需，见下节 |
| `MAX_MESSAGE_BYTES` | `262144` | 单条密文上限（256KB） |
| `MAX_JSON_BYTES` | `1mb` | 请求体上限（头像 base64 需 1mb；nginx 的 `client_max_body_size` 要 ≥ 此值） |
| `RATE_LIMIT_MS` | `200` | 普通消息最小间隔。WebRTC 信令不参与此限流 |
| `SIGNAL_BURST_LIMIT` / `SIGNAL_WINDOW_MS` | `120` / `10000` | 信令滑动窗口防刷（10 秒 120 条，正常通话远达不到） |
| `OFFLINE_QUEUE_LIMIT` / `OFFLINE_QUEUE_TTL_MS` | `100` / `86400000` | 单用户离线暂存条数与保留时长（24h） |

> **关于 `.env` 与系统环境变量**：`.env` 只填充**尚未设置**的键。
> 这意味着 pm2 / Docker 注入的环境变量优先级更高，仓库里那份开发用 `.env` 不会在生产环境里生效。

---

## 跨运营商通话（TURN）

默认只配了 Google STUN。**只有 STUN 时，两台设备若都在对称型 NAT（常见于 4G / 企业网）后面，通话会连不通** —— 表现为"对方响铃但接通后无画面/无声音"。

生产环境建议补一个 TURN 中继：

**方案 A：自建 coturn**

```bash
sudo apt install -y coturn
# 编辑 /etc/default/coturn 取消注释 TURNSERVER_ENABLED=1
# 编辑 /etc/turnserver.conf 至少配置：
#   listening-port=3478
#   realm=你的域名
#   user=habitat:你的密码
#   lt-cred-mech
#   fingerprint
sudo systemctl enable --now coturn
```

安全组放行 3478（UDP/TCP）与 49152-65535（UDP）。

**方案 B：阿里云云通信 TURN**（按量付费，免运维）

购买后在服务端 `.env` 填入：

```env
TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp
TURN_USERNAME=your-username
TURN_CREDENTIAL=your-password
```

重启服务即可，`hello` 消息会自动把完整 `iceServers` 下发给前端。

验证是否生效：浏览器控制台执行 `chrome://webrtc-internals`，
看候选地址里是否出现 `relay` 类型的候选。

---

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/healthz` | 存活探针（不需鉴权，供负载均衡/监控用） |
| `GET` | `/api/health` | 健康检查（含配置摘要） |
| `POST` | `/api/auth/register` | 注册，返回 `token` + `wsUrl` + `iceServers` |
| `POST` | `/api/auth/login` | 登录 |
| `POST` | `/api/auth/logout` | 登出（吊销当前令牌） |
| `GET` | `/api/me` | 当前用户资料 |
| `PATCH` | `/api/me` | 更新昵称 / 签名 / 头像颜色 |
| `POST` | `/api/me/avatar` | 上传头像（data URI，≤400KB） |
| `POST` | `/api/me/password` | 修改密码（`{oldPassword, newPassword}`） |
| `GET` | `/api/users` | 用户列表（支持 `?q=` 搜索） |
| `POST` | `/api/ws-ticket` | 签发一次性 WebSocket 票据 |
| `WS` | `/relay?token=xxx` | 消息与信令中转 |

WebSocket 消息类型：`message`、`typing`、`key-exchange`、`call-offer`、
`call-answer`、`call-ice`、`call-end`、`ping`。

---

## 测试

```bash
cd new-chat/server

# 启动一个测试实例
PORT=3011 node server.js

# 另开一个终端：一次跑完所有套件（140 项）
BASE=http://127.0.0.1:3011 npm run test:all
```

也可以单独跑：

| 命令 | 覆盖内容 | 项数 |
|------|----------|------|
| `npm test` | 服务端端到端（健康检查 / 鉴权 / 中继 / 信令 / 离线补投 / 边界安全） | 48 |
| `npm run test:layout` | 三态响应式布局（6 个视口下的栅格与抽屉定位） | 33 |
| `npm run test:login` | 登录流程、过场动画、连接指示灯 | 26 |
| `npm run test:frontend` | 前端运行时（jsdom 真跑，捕获 TDZ 等错误） | 11 |
| `npm run test:lan` | 局域网连通性（presence 广播 / 实时投递） | 10 |
| `npm run demo` | 双客户端互通演示（逐步打印原始报文） | — |

`demo-chat.js` 适合肉眼确认链路是否正常 —— 它会依次演示注册登录、
建立长连接、加密消息投递、打字状态、公钥交换、**拨号通话（含"发完消息立刻拨号"这个
历史回归场景）**、ICE 候选交换、挂断、离线补投、心跳保活，并把每一步的原始报文
打印出来。

> **测试账号会自动清理。** `test-relay.js` 与 `demo-chat.js` 跑完会删掉自己创建的
> 账号（仅在本机直连时生效），所以不会污染好友列表。若库里已经有历史残留，
> 用 `npm run cleanup:users` 预览、加 `--apply` 执行删除。

> 若测试输出 `⚠ 登录接口触发限流（429）`，是因为登录接口有防爆破限制
> （10 分钟 40 次）。这是预期行为 —— 换个端口重启服务端再跑即可。

---

## 常见故障排查

**服务起不来，日志报 `EADDRINUSE`**
端口被占用。`lsof -i:3000` 找到进程，或换 `PORT=3011`。

**手机能打开页面但消息发不出去**
检查 WebSocket 是否被拦。浏览器 → F12 → Network → WS，
看 `/relay` 连接是否 101 Switching Protocols。
若连接被 400 关闭，多半是 nginx 漏了 `Upgrade` / `Connection` 头（见 `nginx.conf.example`）。

**同一局域网里双方都在线，却显示「当前离线」、消息发不出去**

这是最容易踩的坑，按顺序排查：

1. **服务端要绑到局域网网卡**，不能只绑 localhost：
   ```bash
   HOST=0.0.0.0 PORT=3000 node server.js
   ```
   用 `http://<本机局域网IP>:3000` 访问（不是 `localhost`），
   两台设备访问的地址必须一致。

2. **看左下角的连接指示灯**。主界面侧栏你的名字下面有一行小字：
   - 「已连接」= 中继通了
   - 「未连接」/「连接失败」= 中继没通，消息只会进离线队列

3. **如果指示灯是红色**，用 `npm run test:lan` 直接验证链路：
   ```bash
   PORT=3000 node verify-lan.js
   ```
   它会检查 wsUrl 是否指向局域网地址、presence 广播是否到达、
   消息能否实时投递，失败时给出具体原因。

4. **检查防火墙**。先跑自检，它会读实际规则并给出结论：
   ```bash
   npm run check:firewall        # 默认检查 3000 端口
   node check-firewall.js 3101   # 或指定端口
   ```
   自检会告诉你：当前网络配置文件是什么、Node 是否已被放行、
   规则覆盖哪些配置文件、端口有没有绑到 `0.0.0.0`。

   **注意一个容易踩的坑**：Windows 防火墙是按「**程序路径** + 网络配置文件」
   分别放行的。如果你有两个 Node（系统装的 + 托管/绿色版的），
   那是两个不同的程序，给其中一个加的规则**不覆盖另一个**。
   另外规则常只勾了「公用」，网络被识别为「专用」时同样不放行。

   如果自检显示规则缺失，用管理员身份运行：
   ```bat
   allow-firewall.bat
   ```
   （右键 →「以管理员身份运行」。脚本是幂等的，重复跑不会产生重复规则。）

   也可以手动到「Windows Defender 防火墙 → 允许应用通过防火墙」里勾上 Node.js。

   > 提示：如果只是自己临时测一下，直接把当前网络配置文件调宽松更快：
   > 但**不建议在公共 WiFi 下这么做**，用上面的按程序放行更安全。

5. **旧版残留的地址缓存**。早期版本会把 wsUrl 写进 localStorage 永久沿用，
   从 `localhost` 换到局域网 IP 后会一直连旧地址。
   当前版本已加同源校验，缓存与页面不同源时会自动丢弃。
   若仍在旧版本上，手动清一次浏览器数据即可。

6. **如果本机自检全过、但另一台设备还是连不上**，
   那问题不在本机，而在网络层。最常见的是**客户端隔离**：

   - 校园网 / 公司 WiFi 常开启「AP 隔离」或「客户端隔离」，
     同网段设备之间互相不可见 —— 这种情况 TCP 根本到不了本机，
     防火墙放行也没用。
   - 验证方法：让另一台设备 `ping <本机IP>`。ping 不通就是被隔离了。
   - **绕过办法**：用手机开热点，把两台设备连到同一个热点下。
     热点的网络通常不做隔离，能直接验证是不是网络的问题。
   - 家里的路由器若有「访客网络」「AP 隔离」选项，关掉即可。

**通话对方不响铃**
1. 先确认 `/relay` 连接正常
2. 看浏览器控制台有没有 `RATE_LIMITED` —— 若旧版本遗留此错误，说明信令被限流误伤，升级到当前版本即可（信令已独立于消息限流）
3. 双方都在 4G / 企业网下且未配 TURN，需按上文补 TURN

**通话能接通但没有声音/画面**
浏览器要求 HTTPS 才允许麦克风摄像头。确认访问的是 `https://`，而非 `http://`。

**改完密码后旧标签页突然掉线**
这是预期行为 —— 改密会吊销该账号的现有令牌，属安全设计。

**登录接口报「尝试过于频繁」**
防爆破限流（10 分钟 40 次），等待或重启服务端即可。生产环境不建议调高。

**升级后登录报「用户名或密码错误」，但密码没错**
若数据库来自早期版本（明文密码），首次登录成功会自动升级为 bcrypt。
若仍失败，检查是否手动改过 `users` 表。

---

## 安全清单

上线前逐项确认：

- [ ] `TOKEN_SECRET` 已改为随机值，且未提交进版本库
- [ ] `.env` 与 `data/` 已在 `.gitignore` 中（本仓库已配置）
- [ ] 已配置 HTTPS，且访问时无证书警告
- [ ] 阿里云安全组已关闭 3000 端口，只留 80 / 443
- [ ] `TRUST_PROXY` 设置为实际代理层数（不是 `true`）
- [ ] 数据库有定期备份
- [ ] 若不需要开放注册，已设 `ALLOW_REGISTER=false`
- [ ] 跨运营商通话场景已配置 TURN

---

## 许可

私有项目，未开源。

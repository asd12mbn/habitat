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

| 环节   | 做法                                               |
| ---- | ------------------------------------------------ |
| 消息内容 | 前端 ECDH P-256 协商密钥 → AES-GCM 加密，服务端只见 `{ct, iv}` |
| 密码存储 | bcrypt 加盐哈希（历史明文密码在首次登录成功时自动升级）                  |
| 登录令牌 | HMAC 签名，服务端可吊销；WebSocket 支持一次性票据                 |
| 离线消息 | 仅暂存密文信封，24 小时后过期                                 |

**服务端不掌握的东西**：消息明文、通话内容、私钥。

---

## 本地开发

```bash
cd new-chat/server
npm install
cp .env.example .env      # 首次；TOKEN_SECRET 随便填，开发环境不校验强度
npm run dev               # 端口取自 .env 的 PORT，本项目统一用 3101
```

浏览器打开 `http://localhost:3101`，注册两个账号（可用两个浏览器或无痕窗口），  
互相发消息即可看到实时投递；点通话按钮可验证 WebRTC 信令。

> **端口口径**：`PORT` 只在 `.env` 里定义（当前 3101），  
> `src/config.js` 的 `3000` 仅仅是「连 `.env` 都没有」时的兜底。  
> 历史上脚本、`start.bat` 文案和 `.env` 写过三个不同的端口，  
> 导致测试连错服务、把假失败当成真故障 —— 现已统一，  
> 并由 `npm run test:infra` 守住这个约定。

### 局域网 / 手机访问：必须用 HTTPS

**这一步不能省。** 浏览器的 `crypto.subtle`（WebCrypto）**只在安全上下文下存在**，  
而安全上下文只有两种：`https://`，或者 `localhost`。  
用 `http://<局域网IP>:3101` 访问时 `crypto.subtle` 是 `undefined` ——  
本应用的端到端加密完全建立在它之上，于是：

```js
app.js:  [send] 发送失败 TypeError: Cannot read properties of undefined (reading 'generateKey')
```

这条报错极具迷惑性，因为**界面一切正常**：页面能开、好友显示在线、  
消息也渲染成「已加密」—— 但对方永远收不到，加密根本没跑起来。

一条命令生成自签证书（自动把本机局域网 IP 写进 SAN）：

```bash
npm run gen:cert
```

它会在 `.env` 需要的位置生成 `certs/cert.pem` + `certs/key.pem`，  
并在 `.env` 里补上这两行（`.env.example` 已给出样例）：

```ini
TLS_CERT=certs/cert.pem
TLS_KEY=certs/key.pem
```

重启服务后，日志里会出现 `TLS : 已启用`，监听地址变成 `https://`。  
手机访问 `https://<电脑局域网IP>:3101`，**首次会提示证书不受信任 ——  
选择「高级 → 继续访问」即可**。自签证书的代价就是这一次点击；  
点过之后浏览器会把它视为安全上下文，加密功能正常。

> 未启用 TLS 时，服务端启动日志会明确警告  
> 「局域网访问必须配证书，否则加密不可用」——  
> 看到这句就别急着测局域网，先跑 `npm run gen:cert`。

### 忘了写 https:// 也能进

启用 TLS 后，服务端在**同一个端口**上同时接受 HTTPS 与明文 HTTP，  
命中明文的请求一律 302 跳到同域名同端口的 `https://`，路径与查询串保持不变：

```
$ curl -i http://10.16.89.12:3101/app.js
HTTP/1.1 302 Found
Location: https://10.16.89.12:3101/app.js
Cache-Control: no-store
```

这一点看着像小优化，其实很关键：只开 HTTPS 的服务收到明文握手会**直接断连**，  
浏览器只给一句「无法访问此网站」，完全看不出是协议写错了。  
另开一个端口做跳转解决不了问题 —— 写错的是**这个端口上的协议**，不是端口本身。

实现方式是偷看 TCP 首字节分流：TLS 握手固定以 `0x16` 开头，  
明文 HTTP 请求行首字节一定是方法名的大写字母。  
用 302 而不是 301，是因为 301 会被浏览器永久缓存，  
换端口或换证书之后会一路跳去旧地址。

明文分支**只做跳转，不跑应用** —— 绝不能让页面在 `http://` 下加载出来，  
否则 `crypto.subtle` 不存在，页面看着正常、消息却永远发不出去。

#### 第二次起不再绕这一趟（HSTS）

只要开了 TLS，服务端就会在 HTTPS 响应里带上 HSTS：

```
$ curl -Ik https://10.16.89.12:3101/
Strict-Transport-Security: max-age=86400; includeSubDomains
```

浏览器记住之后，访问同一主机就会**直接发 https**，不再先来一次 http 再被弹过来。  
少了这次往返，手机上「输完地址等半天」的体感会明显改善 ——  
局域网里那次重定向本身只有几毫秒，慢的是多出来的一个来回加一次 TLS 握手。

`max-age` 默认一天（`HSTS_MAX_AGE`，单位秒）：每次成功访问都会刷新，  
够用又不会像一年那样在以后想改用 http 时把自己锁死。  
要用 http 抓包调试时把它设成 `0` 即可关闭。

> 想彻底消除「不受信任」提示，需要受信任证书：  
> 见下文「配置域名与 HTTPS」。生产环境务必走那条路径。

> **关于 COOP / Origin-Agent-Cluster 控制台警告**：  
> 这两个头是 helmet 默认加的，在 `http://<IP>` 下会被浏览器忽略并刷警告，  
> 属正常现象。本项目已显式关闭 `Origin-Agent-Cluster`（用不到该能力），  
> 换成 HTTPS 后控制台即恢复干净。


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
├─ verify-status-sync.js  在线状态实时同步 + HTTPS 直达（57 项，含真实两端往返与 jsdom 点击）
├─ test-relay.js          服务端端到端测试（48 项，跑完自动清理测试账号）
├─ verify-test-infra.js   测试基础设施自检（44 项，防「脚本自己坏了」）
├─ verify-secure-context.js 安全上下文与 HTTPS（37 项，防加密静默失效 + HTTP 自动跳转）
├─ verify-e2e-decrypt.js  端到端解密与重连凭据（25 项，含真实中继往返）
├─ verify-decrypt-heal.js app.js 密钥自愈行为（4 项，jsdom 跑真实代码）
├─ verify-ws-constants.js 连接状态判断不依赖全局常量（7 项）
├─ verify-chat-flow.js    收/发消息链路验证（19 项，含真实 DOM 交互）
├─ lib-resolve-target.js  被测服务地址统一解析（自动探测端口与协议）
├─ verify-frontend.js     前端运行时校验（jsdom，11 项）
├─ verify-layout.js       三态响应式布局回归（6 个视口，33 项）
├─ verify-mobile.js       手机端交互落点验证（30 项，含触控尺寸）
├─ verify-login-flow.js   登录流程与过场动画校验（26 项）
├─ verify-info-toggle.js  详情面板开关行为校验（12 项）
├─ verify-lan.js          局域网连通性校验（10 项）
├─ gen-cert.js            生成局域网自签证书（HTTPS 必需）
├─ certs/                 证书与私钥（已在 .gitignore 中排除）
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

| 项目 | 建议                                                 |
| -- | -------------------------------------------------- |
| 系统 | Alibaba Cloud Linux 3 / Ubuntu 22.04               |
| 规格 | 1 核 2G 起（`better-sqlite3` 编译需要约 1G 内存，1 核 1G 可能失败） |
| 带宽 | 1 Mbps 起；通话走 P2P，不占服务器带宽                           |
| 磁盘 | 40G 起；数据盘可选，用于挂载数据库                                |

**安全组放行规则：**

| 端口   | 用途              | 是否必须               |
| ---- | --------------- | ------------------ |
| 22   | SSH             | 必须                 |
| 80   | HTTP（证书校验 + 跳转） | 必须                 |
| 443  | HTTPS / WSS     | 必须                 |
| 3000 | 直连试运行           | 仅调试期，套上 nginx 后请关闭 |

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

| 变量                                                | 默认                 | 说明                                                                                           |
| ------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                        | `development`      | `production` 时强制校验 `TOKEN_SECRET` 强度                                                         |
| `PORT`                                            | `3000`             | 监听端口                                                                                         |
| `HOST`                                            | `0.0.0.0`          | 监听地址                                                                                         |
| `TOKEN_SECRET`                                    | —                  | **生产必改**。生成：`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `PUBLIC_URL`                                      | 空                  | 留空 = 按请求 Host 自动推导（推荐）。用了 CDN / 端口映射时才手动填                                                    |
| `DB_PATH`                                         | `data/habitat.db`  | SQLite 位置。阿里云建议指向数据盘，如 `/data/habitat/habitat.db`                                            |
| `TRUST_PROXY`                                     | `1`                | 反向代理层数。nginx 单层填 `1`，直连填 `0`。**不要填 `true`**                                                  |
| `CORS_ORIGIN`                                     | 空                  | 留空 = 仅同源。前后端不同域时填前端地址，逗号分隔                                                                   |
| `ALLOW_REGISTER`                                  | `true`             | 设为 `false` 可关闭新用户注册                                                                          |
| `ICE_SERVERS`                                     | Google STUN        | STUN 列表，逗号分隔                                                                                 |
| `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` | 空                  | 跨运营商通话所需，见下节                                                                                 |
| `MAX_MESSAGE_BYTES`                               | `262144`           | 单条密文上限（256KB）                                                                                |
| `MAX_JSON_BYTES`                                  | `1mb`              | 请求体上限（头像 base64 需 1mb；nginx 的 `client_max_body_size` 要 ≥ 此值）                                 |
| `RATE_LIMIT_MS`                                   | `200`              | 普通消息最小间隔。WebRTC 信令不参与此限流                                                                     |
| `SIGNAL_BURST_LIMIT` / `SIGNAL_WINDOW_MS`         | `120` / `10000`    | 信令滑动窗口防刷（10 秒 120 条，正常通话远达不到）                                                                |
| `OFFLINE_QUEUE_LIMIT` / `OFFLINE_QUEUE_TTL_MS`    | `100` / `86400000` | 单用户离线暂存条数与保留时长（24h）                                                                          |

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

| 方法      | 路径                   | 说明                                     |
| ------- | -------------------- | -------------------------------------- |
| `GET`   | `/healthz`           | 存活探针（不需鉴权，供负载均衡/监控用）                   |
| `GET`   | `/api/health`        | 健康检查（含配置摘要）                            |
| `POST`  | `/api/auth/register` | 注册，返回 `token` + `wsUrl` + `iceServers` |
| `POST`  | `/api/auth/login`    | 登录                                     |
| `POST`  | `/api/auth/logout`   | 登出（吊销当前令牌）                             |
| `GET`   | `/api/me`            | 当前用户资料                                 |
| `PATCH` | `/api/me`            | 更新昵称 / 签名 / 头像颜色                       |
| `POST`  | `/api/me/avatar`     | 上传头像（data URI，≤400KB）                  |
| `POST`  | `/api/me/password`   | 修改密码（`{oldPassword, newPassword}`）     |
| `GET`   | `/api/users`         | 用户列表（支持 `?q=` 搜索）                      |
| `POST`  | `/api/ws-ticket`     | 签发一次性 WebSocket 票据                     |
| `WS`    | `/relay?token=xxx`   | 消息与信令中转                                |

WebSocket 消息类型：`message`、`typing`、`key-exchange`、`call-offer`、  
`call-answer`、`call-ice`、`call-end`、`ping`。

---


## 测试

```bash
cd new-chat/server

# 启动一个测试实例
PORT=3011 node server.js

# 另开一个终端：一次跑完所有套件（530 项）
BASE=http://127.0.0.1:3011 npm run test:all
```

也可以单独跑：

| 命令                      | 覆盖内容                                      | 项数 |
| ----------------------- | ----------------------------------------- | -- |
| `npm run test:actions`  | 消息操作（引用 / 撤回 / 转发 / 保存图片的接线与行为）           | 79 |
| `npm test`              | 服务端端到端（健康检查 / 鉴权 / 中继 / 信令 / 离线补投 / 边界安全） | 48 |
| `npm run test:infra`    | 测试基础设施自检（端口口径 / 清理逻辑 / 限流器）               | 50 |
| `npm run test:perf`     | 加载性能（gzip 压缩 / 缓存策略 / 启动并发）               | 35 |
| `npm run test:file`     | 附件传输与通话计时器                                | 29 |
| `npm run test:crypto`   | 端到端加密实证（线路上无明文 / 第三方解不开）        | 17 |
| `npm run test:status`   | 在线状态实时同步 + HSTS 直达（含真实两端往返）        | 57 |
| `npm run test:layout`   | 三态响应式布局（6 个视口下的栅格与抽屉定位）                   | 33 |
| `npm run test:mobile`   | 手机端交互落点与触控尺寸（真实点击底部导航）                    | 30 |
| `npm run test:login`    | 登录流程、过场动画、连接指示灯                           | 26 |
| `npm run test:secure`   | 安全上下文与 HTTPS + HTTP 自动跳转                  | 37 |
| `npm run test:e2e`      | 端到端解密 + 一次性票据（可跑真实中继）                     | 25 |
| `npm run test:chat`     | 收 / 发消息链路（含真实 DOM 交互）                     | 19 |
| `npm run test:info`     | 详情面板开关行为                                  | 12 |
| `npm run test:frontend` | 前端运行时（jsdom 真跑，捕获 TDZ 等错误）                | 11 |
| `npm run test:lan`      | 局域网连通性（presence 广播 / 实时投递）                | 10 |
| `npm run test:ws`       | 连接状态判断（不依赖全局 `WebSocket.OPEN`）            | 7  |
| `npm run test:heal`     | 密钥自愈（解密失败后能否自动恢复）                         | 4  |
| `npm run demo`          | 双客户端互通演示（逐步打印原始报文）                        | —  |

`test:e2e` 默认只跑离线部分（密码学复现 + 静态断言）。想让它连真实服务端  
走一遍「双端中继解密」，额外传入地址：

```bash
PROBE_PORT=3101 PROBE_BASE=https://127.0.0.1:3101 npm run test:e2e
```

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

## 消息操作（引用 / 撤回 / 转发 / 保存）

消息气泡上有一组操作按钮。桌面端鼠标悬停时出现，手机端常显（触屏没有 hover，  
藏起来就等于点不到）。

| 操作 | 说明                                       |
| -- | ---------------------------------------- |
| 引用 | 把原消息的摘要挂到输入框上方，随下一条消息一起发出；点引用块可跳回原消息并高亮  |
| 转发 | 选一位好友，把内容作为**新消息**投递（重新生成 id、发送者改为自己）    |
| 撤回 | 仅自己发出的消息可撤；会同时给对方发一条 `recall` 信令，让两端记录一致 |
| 删除 | 仅本机删除，不影响对方                              |

已撤回的消息保留一个虚线占位气泡，而不是直接消失 —— 直接消失会让对话  
「凭空少一条」，双方条数对不上。图片消息右下角额外有一个下载按钮，  
点一下存到本机（图片在内存里是 `blob:` 地址，直接右键另存往往拿不到文件）。

撤回与转发都按**消息 id** 定位，不用数组下标 —— 下标会随删除而漂移，  
导致撤错消息。

---

## 附件传输（图片 / 文件真的能发到对方）

附件用与文本消息**同一把** E2EE 会话密钥加密，服务端全程只看到密文，  
连文件名都拿不到（元信息本身也是加密后随信封送达的）。

流程：整份文件加密一次 → 密文切成 128KB 的片 → 每片**独立** base64  
→ 走独立的 `file` 通道送达 → 对端拼回、解密、存进自己的保险库。

几个看着别扭但必须这么做的地方：

| 决定                      | 原因                                                  |
| ----------------------- | --------------------------------------------------- |
| 先切密文字节，再各自 base64       | 反过来（整体 base64 后切字符串）切出的片段不是合法 base64，对端 `atob` 直接抛错 |
| 走独立 `file` 通道，不走普通消息    | 普通消息有 200ms 最小间隔，密集分片必然被 `RATE_LIMITED` 丢弃          |
| 分片**不进**离线队列            | 一个文件几十上百片会把「每用户 100 条」的上限挤爆，把真正的聊天消息顶掉              |
| 对方离线就明确报 `PEER_OFFLINE` | 附件「显示已发送但对方没收不到」是最难排查的故障，宁可弹提示也不假装成功                |
| 上限 25MB / 单片 128KB      | 防止内存被拖爆；服务端另按 `MAX_FILE_CHUNK_BYTES` 兜底校验           |

`b64encode` 必须分块拼接：`String.fromCharCode(...arr)` 一次 spread 十几万个  
参数会直接爆调用栈，原来那行只够处理密钥和短文本，编码文件分片必炸。

---

## 在线状态（切了对方立刻能看到）

三档：`在线` / `离开` / `隐身`。切换后通过独立的 `status` 通道广播，对方**实时**刷新。

关键点在于「连接在线」和「自选状态」是两件事，必须分开存：

| 概念       | 含义                       | 谁来决定     |
| -------- | ------------------------ | -------- |
| 连接在线     | 消息能不能实时送达（客观事实）         | 服务端连接状态  |
| 自选状态     | 我想让别人看到我是什么样（意愿）        | 用户点击     |

合成规则在前端 `statusView()`：`没连上 → 离线`；`隐身 → 对别人也是离线`；其余按所选显示。

几个容易踩的点：

- **`隐身` 不能把 `online` 置 false。** `online` 是「能不能实时送达」的依据，  
  改了它前端会误判要走离线队列；隐身只是**展示层**的换算。
- **重连必须补发一次自己的状态。** 服务端在断开时就把状态记录清掉了，  
  不补发的话刷新一次页面，「离开」会悄悄变回「在线」。
- **新人上线要在 `hello` 里拿到整份状态表**，  
  否则它只能把所有人先显示成「在线」，要等对方下次切换才纠正。
- **`在线状态可见` 开关接的是同一套机制**：关掉即按 `隐身` 上报，别人看到就是离线。

```text
A 点「离开」 → {type:"status", status:"away"} → 服务端校验 + 广播
                                             → B 收到 {type:"status", userId:A, status:"away"} → 立刻重绘
```

非法取值会被服务端挡下并返回 `BAD_STATUS`，且**不会**广播给别人。

---

## 加密是真的吗？（怎么验证）

界面上不再印任何「已加密」字样 —— **文案不能证明任何事**，
要证明就得看线路上到底传了什么。

`npm run test:crypto` 做的正是这件事（17 项，全部基于真实密码学运算）：

| 断言 | 说明 |
|------|------|
| 密文中不含明文 | 把标记明文加密后，在 `ct` 里搜不到它 |
| **密文不是明文的简单编码** | 防止「漏了 encrypt、只是 base64 一下」这种假加密蒙混过关 |
| 第三方解不开 | 只给第三方双方公钥（公钥本来就在线路上明文传），解密必然失败 |
| 改一个字节就解不开 | AES-GCM 是认证加密，篡改会被发现 |
| 附件同样受保护 | 分片里、分片拼起来之后，都搜不到文件明文 |
| 服务端没有解密能力 | 源码里搜不到任何 `subtle.decrypt` |

想自己看真实流量，可以抓一段线上帧：

```json
{"type":"message","id":"4d2751d7-…","from":"b044c553-…","to":"35b19779-…",
 "payload":{"iv":"FRf10MP9TO2iRIJx","ct":"bY7XljF0I5n15vKzakMqxUES9ZY…","spk":"BNLx…"}}
```

服务端能看到、能存下的**只有** `iv`（初始向量）、`ct`（密文）、`spk`（发送方公钥）
这三样，外加收发双方的 id 和时间戳。它既没有你的私钥，也没有对方的私钥，
因此派不出会话密钥 —— 存一百年也解不开。

流程上：两端各生成一把**不可导出**的 P-256 密钥对（存在浏览器里，取不出来），
公钥经服务端交换，各自用「自己的私钥 + 对方公钥」做 ECDH 派生出同一把
AES-256-GCM 会话密钥。私钥从不离开设备，服务端全程只搬运密文。

---

## 通话稳定性

- **接通即撤「无人接听」计时器**。它是呼叫阶段的超时（45 秒），  
  不撤的话通话满 45 秒会被自己掐断，而提示写的是「对方无响应」——  
  实际早就接通了，提示完全指错方向。
- **`disconnected` 不立即挂断**。WebRTC 的这个状态经常是短暂抖动  
  （切 WiFi、弱网、后台切前台），几秒内会自己恢复；立刻拆连接会把  
  好好在打着的电话挂掉。给 3 秒宽限，期间恢复就不挂。
- `failed` 仍然立即结束 —— 那个状态不会自愈。

---

## 加载性能

手机端刷新慢、电脑端快，基本都是**传输体积**和**串行等待**造成的。  
本项目做了三件事：

**1. gzip 压缩（零依赖）**  
四个前端文件合计约 254KB 纯文本，用 Node 内置 `zlib` 压缩到约 75KB（3.4 倍）。  
只压缩文本类型，图片 / 视频不压（已经是压缩格式，再压几乎不减小还费 CPU）。

```
app.js           134KB →  44KB
styles.css        73KB →  17KB
index.html        39KB →   9KB
relay-client.js   13KB →   5KB
```

实现上有个必须绕开的坑：**不能把 `zip.write()` 的返回值当成 `res.write()` 的返回值**  
交给 `pipe`，否则 `pipe` 会在 64KB 处暂停等 `res` 的 `drain`，而 socket 从未背压过，  
永远不会 emit —— 响应卡在半路直到超时。所以这里是「攒齐了一次性压」，  
`res.write` 恒返回 `true`。

**2. 缓存策略**  
HTML 不缓存（保证改完立刻生效）；CSS / JS 用 ETag 协商缓存（没变就回 304 空 body）；  
图片等二进制长缓存。注意别用 `maxAge: 0` —— 它会下发 `max-age=0`，  
浏览器对每个文件都要回源问一遍，手机 RTT 高的时候就是肉眼可见的等待。

**3. 启动并发**  
`initializeApp` 里「本机保险库初始化」与「问服务端我是谁」互不依赖，并发发起；  
`initAfterAuth` 里好友列表与 WebSocket 握手同样并行，不再串行 await。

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

1. **先分清是「显示离线」还是「消息发不出去」**——两者根因完全不同：
   - 显示离线 → 中继没连上，看第 2~4 步
   - **能看到对方在线、但消息发不出去** → 连接是通的，  
     问题在收发链路，直接看第 5 步
2. **服务端要绑到局域网网卡**，不能只绑 localhost：
   ```bash
   HOST=0.0.0.0 PORT=3101 node server.js
   ```
   用 `http://<本机局域网IP>:3101` 访问（不是 `localhost`），  
   两台设备访问的地址必须一致。
3. **看左下角的连接指示灯**。主界面侧栏你的名字下面有一行小字：
   - 「已连接」= 中继通了
   - 「未连接」/「连接失败」= 中继没通，消息只会进离线队列
4. **如果指示灯是红色**，用 `npm run test:lan` 直接验证链路：
   ```bash
   npm run test:lan
   ```
   它会检查 wsUrl 是否指向局域网地址、presence 广播是否到达、  
   消息能否实时投递，失败时给出具体原因。
5. **能在线但发不出消息？** 跑这两个前端链路检查：
   ```bash
   npm run test:chat      # 收/发消息链路（含真实 DOM 交互）
   npm run test:ws        # 连接状态判断是否可靠
   ```
   这类问题通常不在服务端（`npm test` 已验证中转投递正常），  
   而是前端以下四处之一，历史上都真实出现过：
   - **`isConnected()` 依赖全局 `WebSocket.OPEN`**：  
     该常量缺失时 `1 === undefined` 恒为 false，  
     发送永远走「当前离线」分支。已改为字面量 `1`。
   - **收到消息时因「会话不存在」提前 return**：  
     新设备/清缓存后第一条消息必被丢弃。已改为交给  
     `appendIncoming` 建档。
   - **密钥交换握手表死**：双方各自只在 hello 时向「当时在线的人」  
     发公钥，先上线的一方不会补发给后上线的一方，  
     消息永远躺在待发队列。已在 `onPresence` 里补发公钥。
   - **`activeId` 初值是写死的示例好友名**（`"yan"`）：  
     首屏进入一个不存在的会话。已改为 `null` 并在拉到好友后自动选中。
6. **检查防火墙**。先跑自检，它会读实际规则并给出结论：
   ```bash
   npm run check:firewall        # 默认检查 3101 端口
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
7. **旧版残留的地址缓存**。早期版本会把 wsUrl 写进 localStorage 永久沿用，  
   从 `localhost` 换到局域网 IP 后会一直连旧地址。  
   当前版本已加同源校验，缓存与页面不同源时会自动丢弃。  
   若仍在旧版本上，手动清一次浏览器数据即可。
8. **如果本机自检全过、但另一台设备还是连不上**，  
   那问题不在本机，而在网络层。最常见的是**客户端隔离**：
   - 校园网 / 公司 WiFi 常开启「AP 隔离」或「客户端隔离」，  
     同网段设备之间互相不可见 —— 这种情况 TCP 根本到不了本机，  
     防火墙放行也没用。
   - 验证方法：让另一台设备 `ping <本机IP>`。ping 不通就是被隔离了。
   - **绕过办法**：用手机开热点，把两台设备连到同一个热点下。  
     热点的网络通常不做隔离，能直接验证是不是网络的问题。
   - 家里的路由器若有「访客网络」「AP 隔离」选项，关掉即可。

**手机上点「我」/「设置」没反应，或打开的是别人的资料**

底部导航的「我」「设置」曾经**都**指向 `#info-panel` ——  
而那是「当前会话的联系人详情」（标题「会话详情 / 隐私与共享」，  
内容是好友的头像、昵称和「删除好友」这类操作）。于是：

- 点「我」→ 看到的是**好友**的资料，不是自己
- 点「设置」→ 打开的又是同一块面板，屏幕内容根本没变

两&#x4E2A;*&#x20;*&#x74;ab 指向同一个对象，从用户视角就是「点了没反应」。  
**这类故障控制台不报任何错***，只能*靠断言「点了之后界面究竟变成什么」才能抓到。

现在 `我` → 个人主页弹窗（资料/通知/隐私/偏好），  
`设置` → 同一个弹窗的「偏好」分区，`会话详情` 仍从聊天页右上角「⋯」进入。

排查命令：

```bash
npm run test:mobile    # 真实点击底部导航，核对每个 tab 的落点
```

同时这轮把手机上这几个弹窗从「居中卡片」改成**全屏页**：  
桌面端它们 `max-width` 只有 400~470px，在 390px 宽的手机上内容区被挤到很窄，  
内部开关的触控高度普遍低于 44px 的可点下限 —— 用户点不准，感觉同样是「没反应」。  
现在统一铺满视口，并保证：

- 可点元素高度 ≥ 44px
- 输入框字号 ≥ 16px（否则 iOS 聚焦时会强制放大页面，视觉上像「点歪了」）
- 顶部留 `env(safe-area-inset-top)`，刘海屏不会盖住关闭按钮

**手机返回键把整个应用退出了，而不是关掉弹窗**  
全屏弹窗（个人主页 / 隐私 / 关于）在视觉上完全盖住了列表页，  
此时按返回键却把底下的会话列表「返回」了，用户会觉得返回键失灵。  
已修正 `popstate` 的优先级：先关全屏弹窗 → 再关抽屉 → 最后才回到列表页。

**控制台报 `Cannot read properties of undefined (reading 'generateKey')`**

**这是本项目最需要记住的一条报错。** 它几乎总是同一个原因：  
页面不是安全上下文（即用 `http://<局域网IP>` 访问）。

`crypto.subtle` 只在 `https://` 或 `localhost` 下存在。缺失时  
`ensureMyKeys()` 一开始就抛错，整条加密链路停摆。  
**但界面看不出异常**：好友仍显示在线、消息也渲染成「已加密」，  
只有接收方永远收不到 —— 因为密文从未被生成。

修复：

```bash
npm run gen:cert     # 生成含局域网 IP 的自签证书
# 确认 .env 里有 TLS_CERT / TLS_KEY，然后重启服务
```

手机改用 `https://<IP>:3101` 访问，首次点「继续访问」跳过证书提示。

> 相关检查：`npm run test:secure` —— 它会在 jsdom 里模拟  
> 「http + 局域网 IP + 无 crypto.subtle」这个真实环境，  
> 断言应用给出「改用 HTTPS」的可操作提示，而不是抛出一个未捕获的 TypeError。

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

# 栖息地 · 阿里云部署包

把「栖息地」部署到阿里云 ECS 用的一套东西。按**后端 / 前端 / 数据库 / 配置 / 脚本**分区，打包后可直接上传。

---

## 1. 包里有什么

```
habitat-deploy/
├─ backend/          后端（Node.js 服务）
│  ├─ server.js        入口：.env 加载、HTTP 路由、优雅退出
│  ├─ src/             config.js · relay.js · store.js · stt.js
│  ├─ package.json     依赖清单（已裁掉开发期脚本）
│  └─ pull-models.js   语音模型拉取工具
├─ frontend/         前端（静态资源，由服务端直接提供）
│  ├─ index.html · app.js · styles.css · relay-client.js
│  ├─ vendor/         繁简转换字典
│  └─ models/         语音识别模型（whisper-base，约 77MB）
├─ database/         数据库
│  ├─ schema.sql        表结构（阅读用，服务自己也会建表）
│  ├─ init.js           建库 / 建账号
│  └─ README.md         备份、恢复、迁移说明
├─ config/           服务器配置
│  ├─ nginx.conf            反代模板（含 WebSocket 升级头）
│  ├─ ecosystem.config.js   pm2 配置
│  └─ habitat-relay.service systemd 单元（pm2 的替代）
├─ scripts/          运维脚本
│  ├─ deploy.sh         一键部署
│  ├─ backup-db.sh      备份数据库
│  ├─ restore-db.sh     恢复数据库
│  ├─ healthcheck.sh    健康检查
│  └─ config-query.js   给上面几个脚本读 .env 用的小工具
├─ .env.example      生产配置模板
└─ README.md         本文件
```

> 打包前建议先自测一遍：`bash scripts/verify-package.sh`。它会按 `deploy.sh`
> 的映射把包装配成应用布局、真的启动一次、跑一遍接口与运维脚本，然后清理干净。
> 用的是 3201 端口和临时目录，不会碰到你正在开发的服务。
> **这个脚本本身不进包**（它是用来验包的，不是给服务器用的）。

**包里刻意没有的东西**（以及为什么）：

| 没有 | 原因 |
| -- | -- |
| `node_modules/` | 400MB，且 `better-sqlite3` / `onnxruntime-node` 是**编译出来的原生模块**，Windows 上编译的在 Linux 跑不起来。必须在服务器上重新装。 |
| `.env` | 含 `TOKEN_SECRET`，泄露即可伪造任意用户身份。由部署脚本在服务器上现场生成。 |
| `data/` | 本地测试库，含测试账号。线上从空库开始。 |
| `verify-*.js` / `test-*.js` | 开发期回归套件（763 项），依赖 jsdom 等 devDependencies。不属于运行时。 |
| `certs/` | 本地自签证书。线上用 Let's Encrypt。 |

---

## 2. 部署（三步）

### 第 1 步：本地打包

```bash
cd new-chat
bash deploy/scripts/pack.sh              # 含语音模型，约 80MB
bash deploy/scripts/pack.sh --no-models  # 不含，约 3MB，服务器上再拉
```

产物：`deploy/dist/habitat-deploy.tar.gz`

打包后建议先自测一遍 —— 它会真的把包装配起来启动一次：

```bash
bash deploy/scripts/verify-package.sh
```

用 3201 端口和临时目录，不会碰到正在开发的服务。23 项全绿再上传。

> 用 `--no-models` 的话，部署脚本会提示你在服务器上执行 `npm run models:pull` 补模型（走 hf-mirror 国内镜像，不需要梯子）。模型只影响语音转文字，不影响其它功能。

### 第 2 步：上传

```bash
scp deploy/dist/habitat-deploy.tar.gz root@<你的公网IP>:/root/
```

### 第 3 步：解压并部署

```bash
ssh root@<你的公网IP>
tar xzf /root/habitat-deploy.tar.gz -C /root
cd /root/habitat-deploy
sudo bash scripts/deploy.sh              # 默认用 pm2
# sudo bash scripts/deploy.sh --systemd  # 或者用 systemd
```

脚本会自动：装 Node.js 20 → 装配代码到 `/opt/habitat-relay` → 编译生产依赖 → 生成带随机密钥的 `.env` → 启动并设开机自启 → 健康检查。

**幂等**：重复执行只更新代码并重启，不会覆盖 `.env` 和 `data/`。

部署完成会打印直连地址 `http://<公网IP>:3101`。**先别把这个地址发给别人** —— 见下一节。

---

## 3. 文件是怎么映射的

包里的分区是**给你看的**，运行时布局由 `deploy.sh` 装配：

| 包内 | 服务器上 |
| -- | -- |
| `backend/*` | `/opt/habitat-relay/` |
| `frontend/*` | `/opt/habitat-relay/public/` |
| `database/*` | `/opt/habitat-relay/database/` |
| `config/ecosystem.config.js` | `/opt/habitat-relay/ecosystem.config.js` |
| `config/nginx.conf` | `/opt/habitat-relay/nginx.conf`（再复制到 `/etc/nginx/conf.d/`） |
| `scripts/*` | `/opt/habitat-relay/scripts/` |

**为什么前端要挪进应用目录**：`server.js` 用 `__dirname/public` 定位前端，语音识别（`src/stt.js`）也从 `public/models` 读模型。所以前端必须落在应用目录**里面**，不能单独放一个目录。

---

## 4. 部署后必做

### 4.1 配 HTTPS（**必做**）

**为什么不能省**：WebCrypto 的 `crypto.subtle` 只在安全上下文可用。用 `http://` 访问时它是 `undefined`，而本应用的端到端加密完全依赖它。

症状极具迷惑性：页面正常打开、好友显示在线、消息也发得出去（草稿已渲染），但对方永远收不到，控制台报 `Cannot read properties of undefined (reading 'generateKey')`。

```bash
# 1. 放行 80 / 443（阿里云控制台 → 安全组）

# 2. 解析域名到公网 IP

# 3. 装 nginx 与 certbot
sudo apt install -y nginx certbot python3-certbot-nginx    # Ubuntu
# sudo dnf install -y nginx certbot python3-certbot-nginx  # Alibaba Cloud Linux

# 4. 套用反代模板（替换域名）
sudo cp /opt/habitat-relay/nginx.conf /etc/nginx/conf.d/habitat.conf
sudo sed -i 's/CHANGE_ME_DOMAIN/你的域名/g' /etc/nginx/conf.d/habitat.conf

# 5. ⚠️ 先注释掉整个 443 段（证书还没签发，nginx -t 会失败），只留 80 做校验
sudo nginx -t && sudo systemctl reload nginx

# 6. 签证书（certbot 会自动改写配置并加上跳转）
sudo certbot --nginx -d 你的域名

# 7. 放开 443 段，再 reload
sudo nginx -t && sudo systemctl reload nginx

# 8. 回阿里云控制台，删掉 3101 端口的安全组规则，只留 80 / 443
```

前端会自动推导 `wss://` 地址，不需要改任何配置。

### 4.2 配 TURN（跨网络通话需要）

只有 STUN 时，两端都在对称型 NAT 后面（4G、公司网络很常见）会出现**接通了但没声音没画面**。

自建 coturn：

```bash
sudo apt install -y coturn
sudo sed -i 's/#TURNSERVER_ENABLED=1/TURNSERVER_ENABLED=1/' /etc/default/coturn
# 编辑 /etc/turnserver.conf：
#   listening-port=3478
#   realm=你的域名
#   user=habitat:你的密码
#   lt-cred-mech
#   fingerprint
sudo systemctl enable --now coturn
```

然后写进 `/opt/habitat-relay/.env`：

```ini
TURN_URLS=turn:你的域名:3478?transport=udp,turn:你的域名:3478?transport=tcp
TURN_USERNAME=habitat
TURN_CREDENTIAL=你的密码
```

⚠️ **两种配错了完全不报错的情况**（详见 `.env.example`）：

1. 填了 `TURN_URLS` 但漏了凭据 → 下发一个无法认证的 TURN，浏览器尝试后静默失败
2. 填了凭据但漏了 `TURN_URLS` → 凭据被静默忽略

两种的症状都和「压根没配」一样。服务启动时会打印 `[config] TURN 配置看起来不完整` 告警 —— 改完 `.env` 重启后**扫一眼日志**确认没有这行。

### 4.3 建账号

```bash
cd /opt/habitat-relay
node database/init.js --user alice --pass '你的密码'
```

或者直接访问网站注册（需先配好 HTTPS）。账号建好后可以把 `.env` 里的 `ALLOW_REGISTER` 改成 `false` 关闭注册。

---

## 5. 日常运维

```bash
cd /opt/habitat-relay

# 状态与日志
pm2 status && pm2 logs habitat-relay        # pm2
systemctl status habitat-relay              # systemd
journalctl -u habitat-relay -f

# 重启（改了服务端代码或 .env 之后必须重启）
pm2 restart habitat-relay
systemctl restart habitat-relay

# 健康检查（含「跑的是不是当前代码」）
bash scripts/healthcheck.sh

# 备份 / 恢复
bash scripts/backup-db.sh
bash scripts/restore-db.sh /root/habitat-backup/habitat-2026-09-19_0300.db
```

**关于恢复**：`restore-db.sh` 会先停服务、把当前库另存一份（`.before-restore-*`，可回退），
换上新库，重启，然后**核对「服务报的账号数 == 恢复后的库」**才算成功。

⚠️ 它**拒绝在服务还活着的时候换库**。这不是多此一举：Linux 允许重命名一个被打开的
文件，所以「在服务运行时换库」会**看起来成功**——`mv` 成功、`cp` 成功、健康检查也过，
但运行中的进程仍持有旧 inode，继续往已被移走的文件里写。你会带着「已经恢复了」的
错觉离开，直到下次重启才发现数据不对。

如果脚本说停不掉（比如服务不由 systemd / pm2 管），它会让你先手工停掉；
确认停好了可以 `FORCE=1 bash scripts/restore-db.sh <备份>` 跳过检查。

**每日自动备份**：

```bash
crontab -e
0 3 * * * bash /opt/habitat-relay/scripts/backup-db.sh >> /var/log/habitat-backup.log 2>&1
```

**更新代码**：本地重新 `pack.sh` → 上传 → 解压 → `deploy.sh`。脚本只覆盖代码，`.env` 和 `data/` 原样保留。

---

## 6. ⚠️ 端口必须三处一致

`3101` 这个数字出现在**三个地方**，必须完全一致：

| 位置 | 作用 |
| -- | -- |
| `.env` 的 `PORT` | 应用监听哪个端口 |
| `config/ecosystem.config.js` 的 `PORT` | pm2 注入的环境变量 |
| `config/nginx.conf` 的 `proxy_pass` | nginx 把请求转给谁 |

**三者不一致的典型症状是 nginx 报 502 Bad Gateway，而服务本身完全正常** —— 很容易误判成「服务没起来」，然后去翻日志、重启服务，全都白费。

还有一个反直觉的点：**pm2 注入的环境变量优先级高于 `.env`**。因为应用加载 `.env` 的规则是「只填充尚未设置的键」（这样生产环境用 pm2 / systemd / Docker 注入的值不会被仓库里那份开发用 `.env` 覆盖）。所以如果你只改了 `.env` 里的 `PORT` 而没改 `ecosystem.config.js`，**改的其实是无效的**。

> 这三处的不一致是真实踩过的坑：早先 `deploy.sh` 写的是 3000、`nginx.conf` 反代 3000，而 `ecosystem.config.js` 注入的是 3101 —— 结果 pm2 让应用监听 3101，nginx 却去连 3000，部署完直接 502。

---

## 7. 常见问题

**部署脚本最后报「健康检查失败」**
看日志：`pm2 logs habitat-relay`。常见原因是原生模块没编译成功。手动装工具链后重跑：

```bash
sudo apt install -y python3 make g++
cd /opt/habitat-relay && npm install --omit=dev
```

**页面能开但消息发不出去 / 通话没反应**
九成是没用 HTTPS。`crypto.subtle` 只在安全上下文存在，`http://` 下加密直接失效。用 `https://` 访问。

**通话接通了但没声音没画面**
跨网络的对称型 NAT。需要 TURN，见 4.2。

**nginx 报 502**
应用没在跑，或者端口不一致。先 `bash scripts/healthcheck.sh`，再核对第 6 节的三处端口。

**改了 `.env` 不生效**
`.env` 在进程启动时读取一次，必须重启。用 `bash scripts/healthcheck.sh` 确认服务是不是还在跑旧代码。

**WebSocket 连不上（页面正常但一直显示离线）**
nginx 的 `/relay` 段少了 `Upgrade` / `Connection` 头。用 `config/nginx.conf` 里的模板，别自己简写。

**语音转文字不能用**
模型没装。`cd /opt/habitat-relay && npm run models:pull`，然后重启。

---

## 8. 安全清单

部署完对着过一遍：

- [ ] `TOKEN_SECRET` 是随机生成的（部署脚本默认就是），且没提交进版本库
- [ ] `.env` 权限 600，`data/habitat.db` 权限 600
- [ ] 安全组只开 22 / 80 / 443，**3101 已关闭**
- [ ] 已配 HTTPS，浏览器地址栏是锁头
- [ ] `ALLOW_REGISTER` 按需关闭
- [ ] 备份 crontab 已配，且**验证过能恢复**（备份没验证过等于没有备份）
- [ ] 确认服务不是以 root 跑（pm2 默认 root；介意的话改用 systemd 并配专用用户）

---

## 9. 这套东西的边界

诚实说明，避免误解：

- **消息不落库**。服务端只是加密消息的转发管道，既不留存也解不开。所以备份的意义主要在账号。
- **单机部署**。在线状态和 WebSocket 连接都在单进程内存里，`instances` 必须为 1。要多机需要先引入 Redis 做跨进程广播。
- **没有长时压测**。功能正确性有 763 项自动化断言兜着，但没有做过持续高负载测试。
- **语音转文字会经过服务器**。这是产品决定（换客户端零下载），代价是语音内容不再是端到端加密的 —— 文字消息仍然加密。详见 `database/README.md` 与项目根目录的交付说明。

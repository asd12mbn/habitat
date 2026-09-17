# 栖息地 · 中转服务端

私密聊天的消息中继服务。服务端只转发密文，不存储、不解读任何消息内容。

## 启动

```bash
cd server
npm install
npm start          # 或 npm run dev（文件变更自动重启）
```

- HTTP: http://192.168.21.1:3000
- WebSocket: ws://192.168.21.1:3000/relay

## REST API

| 方法 | 路径 | 说明 | 鉴权 |
|------|------|------|------|
| POST | /api/auth/register | 注册 `{ username, password, displayName }` | - |
| POST | /api/auth/login | 登录，返回 `{ token, user, wsUrl }` | - |
| GET  | /api/me | 当前用户信息 | Bearer token |
| GET  | /api/users?q= | 用户列表（含在线状态） | Bearer token |
| GET  | /api/health | 健康检查 | - |

## WebSocket 协议

连接：`ws://192.168.21.1:3000/relay?token=<登录token>`

**客户端 → 服务端**

```jsonc
{ "type": "message", "to": "<userId>", "payload": { "cipherText": "...", "iv": "..." } }
{ "type": "typing", "to": "<userId>" }
{ "type": "key-exchange", "to": "<userId>", "payload": { "publicKey": "..." } }
{ "type": "ping" }
```

**服务端 → 客户端**

```jsonc
{ "type": "hello", "user": {...}, "onlineUsers": [...] }   // 握手
{ "type": "message", "id": "...", "from": "...", "payload": {...}, "ts": ... }
{ "type": "presence", "userId": "...", "online": true }
{ "type": "typing", "from": "..." }
{ "type": "key-exchange", "from": "...", "payload": {...} }
{ "type": "ack", "id": "...", "status": "relayed" }        // 消息已转发
{ "type": "pong", "ts": ... }
{ "type": "error", "code": "...", "message": "..." }
```

## 测试

```bash
node test-relay.js   # 端到端测试：注册/登录/中继/presence/打字/密钥交换/鉴权
```

## 前端接入

`../outputs/relay-client.js` 提供浏览器端 SDK：

```html
<script src="./relay-client.js"></script>
```

```js
const relay = new RelayClient("ws://192.168.21.1:3000/relay");
relay.onMessage((msg) => { /* 渲染收到的密文消息 */ });
relay.onPresence((userId, online) => { /* 更新在线状态 */ });
await relay.connect(token);
relay.sendMessage(userId, { cipherText, iv });
```

## 目录结构

```
server/
├── server.js        # 入口：Express REST + WebSocket
├── test-relay.js    # 端到端测试
└── src/
    ├── config.js    # 端口、限流、消息大小上限等
    ├── store.js     # 内存存储（用户/会话/在线状态）
    └── relay.js     # WebSocket 中继核心
```

## 生产环境注意

- 密码目前明文存储，需换 bcrypt
- 内存存储，重启丢数据，需换数据库
- CORS 全开，需收紧
- Token 为随机 UUID，生产建议 JWT + 过期刷新
- 需上 HTTPS/WSS（如 nginx 反代 + Let's Encrypt）

## 部署到阿里云 ECS

### 1. 购买 ECS

- 登录阿里云控制台 → 搜索"云服务器 ECS"
- 选择**共享标准型 s6**（1 核 2G，新用户免费试用）
- 镜像：**Windows Server 2022 数据版**
- 开放安全组端口：**3000**（TCP）

### 2. 上传代码

**方式 A：直接上传文件**
- 在阿里云 ECS 控制台 → 远程连接 → 上传 `server` 文件夹到 `C:\habitat-relay\`

**方式 B：本地打包上传**
- 本机打包 `server` 目录为 zip，上传到 `C:\habitat-relay\`

### 3. Windows 上安装运行

**步骤 1：安装 Node.js**
- 在 ECS 上打开浏览器访问 https://nodejs.org 下载 Windows x64 安装包
- 或在命令行执行：
```powershell
Invoke-WebRequest -Uri "https://nodejs.org/dist/v18.20.0/node-v18.20.0-x64.msi" -OutFile "$env:TEMP\node.msi"
Start-Process msiexec -ArgumentList "/i $env:TEMP\node.msi /quiet" -Wait
```

**步骤 2：安装依赖**
```powershell
cd C:\habitat-relay\server
npm install
```

**步骤 3：配置环境**
```powershell
copy .env.example .env
notepad .env
```
修改 `PUBLIC_URL` 和 `TOKEN_SECRET`。

**步骤 4：启动服务**
```powershell
node server.js
```
或双击运行 `deploy.bat`。

**后台常驻运行**（推荐）：
```powershell
# 使用 NSSM 将 Node.js 注册为 Windows 服务
choco install nssm
nssm install HabitatRelay "C:\Program Files\nodejs\node.exe" "C:\habitat-relay\server\server.js"
nssm start HabitatRelay
```

### 4. 访问

- 浏览器打开 `http://你的ECS公网IP:3000`
- 手机在其他网络下也访问 `http://你的ECS公网IP:3000`

### 5. 常用命令

```powershell
# 查看服务状态
nssm status HabitatRelay

# 重启
nssm restart HabitatRelay

# 查看日志
nssm tail HabitatRelay

# 停止
nssm stop HabitatRelay
```

### 6. 注意事项

- Windows 防火墙需放行 3000 端口：`netsh advfirewall firewall add rule name="Habitat" dir=in action=allow protocol=TCP localport=3000`
- ECS 安全组也要放行 3000 端口
- `.env` 中的 `PUBLIC_URL` 必须填公网 IP

### Nginx 反代（可选，走 80/443 端口）

如需用域名访问，可安装 nginx 反代：
```nginx
server {
    listen 80;
    server_name 你的域名.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}
```
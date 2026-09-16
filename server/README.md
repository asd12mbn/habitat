# 栖息地 · 中转服务端

私密聊天的消息中继服务。服务端只转发密文，不存储、不解读任何消息内容。

## 启动

```bash
cd server
npm install
npm start          # 或 npm run dev（文件变更自动重启）
```

- HTTP: http://localhost:3000
- WebSocket: ws://localhost:3000/relay

## REST API

| 方法 | 路径 | 说明 | 鉴权 |
|------|------|------|------|
| POST | /api/auth/register | 注册 `{ username, password, displayName }` | - |
| POST | /api/auth/login | 登录，返回 `{ token, user, wsUrl }` | - |
| GET  | /api/me | 当前用户信息 | Bearer token |
| GET  | /api/users?q= | 用户列表（含在线状态） | Bearer token |
| GET  | /api/health | 健康检查 | - |

## WebSocket 协议

连接：`ws://localhost:3000/relay?token=<登录token>`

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
const relay = new RelayClient("ws://localhost:3000/relay");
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
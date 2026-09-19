# 栖息地 · Linux 服务器部署指南

> 这份文档是**在真实服务器上踩完坑之后写的**。
> 每一条「坑」都对应一次真实的失败，不是理论推演。
>
> 目标环境：阿里云 ECS / Alibaba Cloud Linux 3 + 宝塔面板 + Node 20

---

## 一、环境要求（**先对齐这三个版本**）

部署前请先确认这三样。**这台机器上它们都「差一点」，而每一个都会以完全不同的报错出现** ——
提前对齐能省掉大量来回：

| 组件 | 需要 | 怎么查 | 不够会怎样 |
| -- | -- | -- | -- |
| **Node.js** | **≥ 20**（推荐 22 LTS） | `node -v` | 原生模块加载后**段错误**（最隐蔽的一种） |
| **gcc / g++** | **≥ 11**（要完整 C++20） | `gcc --version` | 编译能过，**运行时段错误** |
| **Python** | **≥ 3.8** | `python3 --version` | `node-gyp` 直接语法错误 |

> Alibaba Cloud Linux 3 / CentOS 8 这类 **RHEL 8 系**系统自带：
> gcc **10.2.1**、Python **3.6.8**、glibc **2.28** —— 三个都不够。

### 把工具链补齐（一次性）

```bash
# gcc 12
dnf install -y gcc-toolset-12
source /opt/rh/gcc-toolset-12/enable     # ⚠️ 只影响当前 shell
gcc --version                             # 必须显示 12.x

# Python 3.11
dnf install -y python3.11
python3.11 --version                      # 必须显示 3.11.x

# 让 gcc 12 对所有新开的终端都生效
echo 'source /opt/rh/gcc-toolset-12/enable' >> ~/.bashrc
```

> ⚠️ `source .../enable` **只对当前 shell 有效**。
> 新开窗口会退回 gcc 10 —— 用它编出来的原生模块会**段错误**。
> 这是最容易前功尽弃的一点。

---

## 二、部署步骤

```bash
# 1. 上传并解压
scp habitat-linux.tar.gz root@<公网IP>:/root/
ssh root@<公网IP>
tar xzf habitat-linux.tar.gz && cd habitat

# 2. 配置
cp .env.example .env
node -e '
const fs = require("fs");
const s = fs.readFileSync(".env", "utf8");
const secret = require("crypto").randomBytes(48).toString("base64url");
fs.writeFileSync(".env", s.replace(/^TOKEN_SECRET=.*$/m, "TOKEN_SECRET=" + secret));
console.log("✓ TOKEN_SECRET 已写入，长度 " + secret.length);
'
```

**`TOKEN_SECRET` 必填**，少于 32 字符生产环境会拒绝启动。

> 别用 `SECRET=$(...)` + `sed` 那种写法 —— shell 变量在某些情况下会展开成空，
> 结果写进去一个空值，而且不报错。上面这条不依赖 shell 变量，更稳。

```bash
# 3. 装依赖
npm ci --omit=dev

# 4. 验证原生模块 —— ★ 必须用 new Database，不能只 require！
node -e "new (require('better-sqlite3'))(':memory:'); console.log('✓ 原生模块正常')"

# 5. 启动试跑
node server.js
```

看到这个就对了：

```
   栖息地 · 私密通讯中转服务
   环境 : production
   监听 : http://0.0.0.0:3101
```

---

## 三、★ 原生模块加载失败的排查顺序

**按这个顺序查，从最省事的开始。**
（这次我反着查了，绕了一大圈。）

### 第 1 步：查依赖声明的 Node 版本要求

```bash
node -p "require('better-sqlite3/package.json').engines"
```

**这一步应该最先做** —— 一行就能看到，而且最权威。

`better-sqlite3` 各版本的要求：

| 版本 | Node 要求 | C++ 标准 |
| -- | -- | -- |
| v13 | **≥ 22** | c++20 + `-flto` |
| v12 | 20.x ~ 26.x | c++20 |
| v11 | 无限制 | c++20 |
| v9 | 无限制 | **c++17** |

> `npm install` 默认**不阻止** `engines` 不匹配，只打一条 `EBADENGINE` 警告。
> **不要忽略它** —— 它正是在说「这个包在你当前的 Node 上不被支持」。

### 第 2 步：看报错的**正文**（不是栈）

```bash
node -e "new (require('better-sqlite3'))(':memory:')" 2>&1 | head -3
```

| 正文关键词 | 含义 | 处理 |
| -- | -- | -- |
| `GLIBC_2.xx not found` | 预编译包要更新的 glibc | 从源码编译（见下） |
| `invalid ELF header` | 二进制是别的平台编的 | 别把本地 `node_modules` 传上来 |
| `cannot open shared object file` | 编译用的 Node ≠ 运行的 Node | 用同一个 Node 重编 |
| `Segmentation fault` | **Node 版本不匹配**（最常见） | 见第 1 步 |
| Python `SyntaxError: invalid syntax`（`:=`） | Python < 3.8 | 装 Python 3.11 |

### 第 3 步：从源码编译（glibc 太老时）

```bash
source /opt/rh/gcc-toolset-12/enable        # gcc 12
cd /www/node/chat/habitat/node_modules/better-sqlite3
node-gyp rebuild --release --python=/usr/bin/python3.11

ls -la build/Release/better_sqlite3.node    # 确认产物生成了
```

> ⚠️ **`npm rebuild better-sqlite3 --build-from-source` 是空操作**，别浪费时间。
> `better-sqlite3` v13 **没有 `install` 脚本**（预编译包直接打在 npm 包里），
> 所以 `npm rebuild` 没有东西可编 —— 它只会打印一句 `successfully` 然后什么都不做。

> ⚠️ **v13 还要删掉预编译包**：`lib/binding.js` 的查找顺序是 `prebuilds/` **优先**，
> 命中就直接用，根本不会看 `build/Release/`：
> ```bash
> rm -f prebuilds/linux-x64.node
> ```
> v12 不需要这一步（它把 binding 放在 `build/Release/`，重编会原地覆盖）。

---

## 四、让它常驻运行（**否则关掉终端就没了**）

前台跑 `node server.js`，一关终端（或断 SSH）进程就被杀。

### 宝塔面板（推荐）

宝塔 → **网站** → **Node 项目** → 启动文件填 `server.js`，Node 版本选 20/22，端口 `3101` → 启动。

> ⚠️ **不要点面板的「安装依赖」按钮** —— 它会用系统默认的 gcc 10.2.1 重编，
> 编出来的二进制会段错误。要重装就先 `source /opt/rh/gcc-toolset-12/enable`。

### pm2

```bash
export PATH="/www/server/nodejs/v20.17.0/bin:$PATH"   # 宝塔的 node 不在 PATH 里
npm install -g pm2
cd /www/node/chat/habitat
pm2 start server.js --name habitat
pm2 save
pm2 startup        # 按它输出的那行命令再执行一次，配开机自启
```

---

## 五、HTTPS（**不是可选项**）

用 `http://` 访问时，页面能开、好友显示在线、消息也发得出去，**但对方永远收不到**。

原因：WebCrypto 的 `crypto.subtle` **只在安全上下文（`https://` 或 `localhost`）存在**，
而端到端加密完全依赖它。控制台会报 `Cannot read properties of undefined (reading 'generateKey')`。

**配好 HTTPS 之前，别把地址发给别人。**

宝塔：网站 → SSL → Let's Encrypt 申请 → 反代到 `127.0.0.1:3101`。

> ⚠️ 反代时 **`/relay` 那段必须带 WebSocket 升级头**：
> ```
> proxy_set_header Upgrade $http_upgrade;
> proxy_set_header Connection "upgrade";
> ```
> 少了它页面正常但一直显示离线。

---

## 六、端口必须三处一致

| 位置 | 值 |
| -- | -- |
| `.env` 的 `PORT` | `3101` |
| `ecosystem.config.js` 的 `PORT` | `3101` |
| nginx 反代的 `proxy_pass` | `127.0.0.1:3101` |

**只要有一处不同，nginx 就报 502，而应用本身是好的** —— 排查方向很容易跑偏。

> 注意 **pm2 注入的环境变量优先级高于 `.env`**，所以改端口要两处一起改。

---

## 七、国内环境的镜像配置

原生模块的预编译二进制默认从 **GitHub Releases** 下载，国内经常超时。
超时后 npm 会回退到源码编译 —— 而源码编译在缺工具链的机器上必然失败。

`.npmrc` 里已经配好（沿用 sharp 的格式）：

```
better_sqlite3_binary_host_mirror=https://registry.npmmirror.com/-/binary/better-sqlite3
```

> ⚠️ 镜像只解决「下载慢」，**解决不了「预编译包与本机 glibc 不兼容」**。
> glibc 太老时，即使下载成功，运行时仍报 `GLIBC_2.xx not found`。

---

## 八、部署后检查清单

- [ ] `node -v` ≥ 20，`gcc --version` ≥ 11，`python3 --version` ≥ 3.8
- [ ] `node -e "new (require('better-sqlite3'))(':memory:')"` 输出 ✓
- [ ] `.env` 的 `TOKEN_SECRET` 非空（`grep -c '^TOKEN_SECRET=.\+' .env` 返回 1）
- [ ] `curl http://127.0.0.1:3101/healthz` 返回 `ok`
- [ ] **关掉终端再开一个，服务仍在**（验证常驻成功）
- [ ] 三处端口一致
- [ ] 已配 HTTPS，浏览器地址栏是锁头
- [ ] `/relay` 反代带 WebSocket 升级头
- [ ] 安全组只开 22 / 80 / 443，**3101 已关闭**
- [ ] 已建账号，且 `ALLOW_REGISTER` 按需关闭
- [ ] 数据库备份 crontab 已配

---

## 九、这次的完整排查链（留档）

用户在阿里云 ECS（Alibaba Cloud Linux 3 + 宝塔 + Node 20.17）上遇到的，
**八步才走到真正的原因**：

| # | 现象 | 原因 |
| -- | -- | -- |
| 1 | `ERR_DLOPEN_FAILED` | 宝塔面板装的 `node_modules` 有问题 |
| 2 | `GLIBC_2.33 not found` | 预编译包要 glibc 2.33，本机 2.28 |
| 3 | `npm rebuild --build-from-source` 无效 | v13 没有 `install` 脚本，该命令是空操作 |
| 4 | `node-gyp rebuild` → Python 语法错误 | 系统 Python 3.6，海象运算符要 3.8+ |
| 5 | 装了 Python 3.11 → **段错误** | gcc 10 只部分支持 C++20 |
| 6 | 换了 gcc 12 → **仍段错误** | **v13 要求 Node ≥ 22，服务器是 Node 20** |
| 7 | 降到 `better-sqlite3@12.4.1` → 编译成功 | — |
| 8 | `✓ 真的能用了` | — |

**教训**：第 7 步的原因（Node 版本）**本该第一步就查** ——
`node -p "require('better-sqlite3/package.json').engines"` 一行的事。
我在第 2~6 步一直怀疑工具链，因为「报错都指向工具链」，
却没先看**依赖自己声明的支持范围**。

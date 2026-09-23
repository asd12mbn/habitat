const http = require("http");
const https = require("https");
const net = require("net");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const zlib = require("zlib");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

/* ---------- .env 加载（支持引号、注释、export 前缀、\r\n） ---------- */
(function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  let content;
  try {
    content = fs.readFileSync(envPath, "utf8");
  } catch {
    return; // 没有 .env 时依赖系统环境变量（如 pm2 / Docker）
  }
  const unquote = (v) => {
    let s = String(v).trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
    return s;
  };
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, "").trim();
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const value = unquote(line.slice(eq + 1));
    /* 只填充「尚未设置」的键。
       这样 .env 适合本地开发（无需手动 export），而在生产环境中
       pm2 / Docker / systemd 注入的真实环境变量拥有更高优先级，
       不会被仓库里那份用于开发的 .env 覆盖。 */
    if (process.env[key] === undefined) process.env[key] = value;
  }
})();

const CONFIG = require("./src/config");
const store = require("./src/store");
const push = require("./src/push");
const { createRelayServer } = require("./src/relay");

const app = express();
app.set("trust proxy", CONFIG.TRUST_PROXY); // 位于 nginx 之后时取真实客户端 IP
app.disable("x-powered-by");

/* 进程启动时刻。改了 server.js / src/*.js 却不重启，服务会一直跑着旧代码 ——
   这个坑踩过两次（最典型的一次：加完 file 分支没重启，两端文件探针全部超时，
   排查时被伪装成「网络不通」）。把启动时刻报出去，就有办法让别人替我们记住：
   对比源码 mtime 与 startedAt，一眼看出该不该重启。
   注意 public/ 下的静态文件是每次请求读盘的，改动不需要重启，不参与比较。 */
const STARTED_AT = new Date().toISOString();

/* ========== 安全响应头（内联 SVG / data: 图标需要放宽 CSP） ========== */
app.use(
  helmet({
    /* ── 显式声明「本站允许用麦克风与摄像头」(#3) ──
     *
     * Permissions-Policy 是一个**默认允许、但可被任何中间层覆盖**的响应头。
     * 一旦它被设成 `camera=(), microphone=()`（部分 nginx 安全模板、
     * 某些 CDN / WAF 的默认策略就是这么写的），浏览器会**直接拒绝**这两类设备，
     * 页面完全看不出来原因 —— 只表现为「拿不到麦克风」。
     *
     * 这里显式写下 `(self)`，有两个作用：
     *   1. 我们的响应**自己**声明了策略，不会被上游的默认值糊住；
     *   2. 排查时 `curl -I` 一眼就能看到服务端确实放行了 ——
     *      省掉「到底是应用没请求、还是策略被挡」这一轮猜测。
     *
     * ⚠️ 它管不了「浏览器要不要重复弹授权框」。授权是否记住、记住多久，
     * 是**浏览器按「源」自己决定的**，服务端无权重写（见 app.js
     * mediaPermissionHint 里的说明）。这个头能保证的只是「不被拦」。 */
    permissionsPolicy: {
      features: {
        camera: ["self"],
        microphone: ["self"],
        /* 屏幕共享目前没做，显式关掉 —— 不该敞着的能力就别敞着 */
        "display-capture": [],
        geolocation: [],
      },
    },
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'", "'unsafe-inline'"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "img-src": ["'self'", "data:", "blob:"],
        "media-src": ["'self'", "data:", "blob:"],
        "connect-src": ["'self'", "ws:", "wss:"],
        "font-src": ["'self'", "data:"],
        "object-src": ["'none'"],
        "base-uri": ["'self'"],
        "form-action": ["'self'"],
        "frame-ancestors": ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    /* Origin-Agent-Cluster 会请求「按源隔离代理集群」。
       本应用用不到它（没有 SharedArrayBuffer / 高频计时器需求），
       而它会在两种情况下刷出控制台警告：
       1) 走 http://<IP> 时该源不是可信源，请求直接被忽略；
       2) 之前已经用 http 访问过同一源，浏览器已把它放进 site-keyed 集群，
          此后即使换成 https 也会提示「无法再改为 origin-keyed」，直到缓存过期。
       关掉它可以让控制台干净，且不损失任何本应用需要的能力。 */
    originAgentCluster: false,
    /* HSTS 在这里**不能**配：helmet 的选项是启动时静态求值的，拿不到 req，
       而「这个请求到底是不是 https」必须按请求判断（应用自己开 TLS 与
       nginx 终结 TLS 两种部署并存）。具体下发逻辑见紧随其后的中间件。 */
    hsts: false,
    referrerPolicy: { policy: "no-referrer" },
  })
);

/* ── HSTS：按「这个请求实际是不是 https」下发 ──
 *
 * 为什么不能只在 IS_PROD 时下发（更早的写法）：
 *   本地 / 内网部署时浏览器每次导航都要先发一次 http、拿到 301、
 *   再重新握手 —— 用户感知到的就是「跳转很慢」。
 *
 * 为什么也不能只看 TLS_ENABLED：
 *   最常见的一种部署是 **nginx 终结 TLS**，应用只在 127.0.0.1 上跑 http。
 *   此时 TLS_ENABLED 恒为 false，HSTS 一次都不下发 ——
 *   于是每个用户每次访问都白付一个「http → 301 → https」的往返。
 *   移动网络下这是实打实的 100~300ms，正是「手机端打开很慢」的来源之一。
 *
 * 所以三条取或，任一成立就下发：
 *   · 应用自己开了 TLS               → 当然是 https
 *   · X-Forwarded-Proto 是 https     → 前面有反代且它老实告知了协议
 *   · IS_PROD                        → 生产部署按文档就是 nginx + TLS
 * 第三条是兜底：即使反代漏配了 X-Forwarded-Proto（宝塔生成的配置就漏了），
 * 生产环境也拿得到 HSTS。
 *
 * 浏览器记住之后会直接走 https，那次多余的往返就永久省掉了。 */
app.use((req, res, next) => {
  if (
    CONFIG.HSTS_MAX_AGE > 0 &&
    (CONFIG.TLS_ENABLED || CONFIG.IS_PROD || req.headers["x-forwarded-proto"] === "https")
  ) {
    res.setHeader("Strict-Transport-Security", `max-age=${CONFIG.HSTS_MAX_AGE}; includeSubDomains`);
  }
  next();
});

/* ========== CORS：默认同源，可通过 CORS_ORIGIN 显式放行 ========== */
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && CONFIG.CORS_ORIGIN.includes(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Vary", "Origin");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

/* ========== gzip 压缩 ==========
 *
 * 为什么必须做：前端是四个未打包的大文件（app.js 132KB / styles.css 72KB /
 * index.html 38KB / relay-client.js 12KB，合计约 254KB 纯文本）。
 * 不压缩时，手机在移动网络下每次「刷新页面」都要重新拉完这 254KB ——
 * 电脑端走局域网 / 宽带感觉不到，手机上就是好几秒白屏。
 * 文本类资源的压缩比通常在 3~4 倍（实测这四份 254KB → 69KB），
 * 属于投入最小、收益最大的一项优化。
 *
 * 为什么自己写而不是装 compression 中间件：
 *   这里只需要「文本资源过一遍 gzip」这一件事，
 *   zlib 是 Node 内置模块，不引入新依赖就不会有供应链与版本升级负担。
 *
 * 为什么只压缩文本类型：
 *   图片 / 视频本身已是压缩格式，再过 gzip 既浪费时间又几乎不减小体积
 *   （偶尔还会变大），白白吃掉 CPU。
 *
 * ⚠️ 为什么改写 res.write / res.end 而不是 res.send：
 *   express.static 用的是 send 模块的**流式**输出（stream.pipe(res)），
 *   根本不经过 res.send —— 早先 override res.send 的版本实测
 *   Content-Length 仍是未压缩的 134074，压缩一次都没生效过，
 *   而且因为「没报错」极难被发现。
 *
 * ⚠️ 为什么是「先攒后压」而不是边收边压（流式 zlib）：
 *   流式版本踩过一个真实的死锁：res.write 若把 zlib 的背压
 *   （zip.write() 的返回值）当作 res.write 的返回值交给 pipe，
 *   pipe 会在 64KB 处暂停并等 res 的 drain；而真正的 socket 从未背压过，
 *   永远不会 emit drain —— 于是响应**永远不结束**。
 *   实测表现为 status=200、收到 65546 字节后挂起到超时。
 *   既然这里要压的全是几百 KB 以内的静态文本，
 *   就攒齐了一次性压，既没有背压问题，逻辑也短得多。
 */
const COMPRESSIBLE = /^(?:text\/|application\/(?:javascript|json|manifest\+json|xml)|image\/svg\+xml)/i;
const COMPRESS_MIN_BYTES = 1024;        // 太小的响应压缩收益不抵头部开销
const COMPRESS_MAX_BUFFER = 4 * 1024 * 1024; // 攒够了 4MB 就放弃压缩，避免为超大响应吃内存

app.use((req, res, next) => {
  const accept = String(req.headers["accept-encoding"] || "");
  /* 只认 gzip：deflate 收益相近但兼容性略差，br 需要额外判断，
     而这里的瓶颈是「254KB 纯文本」，gzip 已经能拿到绝大部分收益。 */
  if (!/\bgzip\b/.test(accept)) return next();
  /* HEAD 无 body，压缩毫无意义，还会把 Content-Length 弄坏 */
  if (req.method === "HEAD") return next();

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  const chunks = [];
  let buffered = 0;
  let decided = false;
  let compressing = false;

  /**
   * 在**第一次**被拦截到的输出时定夺是否压缩。
   *
   * ⚠️ 为什么不能放在 writeHead 钩子里（这是踩过的坑）：
   *   writeHead 只在真正往 socket 写第一字节时才由 Node 隐式触发，
   *   而那时我们早就已经「要么压缩、要么放行」地处理完了第一个 chunk ——
   *   判断永远晚一步，结果是第一个 chunk 被原样写出、
   *   头部被刷出去，之后才想起来要压缩，于是
   *   `setHeader` 抛 ERR_HTTP_HEADERS_SENT。
   *
   *   正确的时机是「第一个 chunk 到达、但还没写过任何字节」这一刻：
   *   此时 res.getHeader 已经能读到 Content-Type（express.static 早就设好了），
   *   而头部尚未序列化，setHeader / removeHeader 都还来得及。
   */
  function decide() {
    if (decided) return compressing;
    decided = true;
    if (res.getHeader("Content-Encoding")) return false;   // 别人已经压过了
    if (res.statusCode === 304) return false;              // 304 无 body
    const type = String(res.getHeader("Content-Type") || "");
    const declared = res.getHeader("Content-Length");
    /* 没有 Content-Length（分块传输）时按「值得压」处理；有则先看体积 */
    const bigEnough = declared === undefined || Number(declared) >= COMPRESS_MIN_BYTES;
    if (!COMPRESSIBLE.test(type) || !bigEnough) return false;

    compressing = true;
    res.setHeader("Content-Encoding", "gzip");
    /* Vary 必须带上：同一个 URL 对支持 / 不支持 gzip 的客户端
       返回的是不同字节，缺了它 CDN 或代理可能把 gzip 版本
       发给不支持压缩的客户端，表现为页面乱码。 */
    res.setHeader("Vary", "Accept-Encoding");
    /* 压缩后的长度与声明值不符，必须撤掉，否则客户端会按旧长度截断响应 */
    res.removeHeader("Content-Length");
    return true;
  }

  res.write = function patchedWrite(chunk, ...rest) {
    if (!decide()) return origWrite(chunk, ...rest);
    if (chunk != null) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, rest[0] || "utf8");
      chunks.push(buf);
      buffered += buf.length;
      /* 攒太多就放弃压缩：把已攒的直接吐出去，并撤掉还没发出的压缩头。
         宁可多花流量，也不能为了省带宽把内存吃穿。 */
      if (buffered > COMPRESS_MAX_BUFFER) {
        compressing = false;
        res.removeHeader("Content-Encoding");
        chunks.forEach((c) => origWrite(c));
        chunks.length = 0;
      }
    }
    return true;   // 始终「可继续写」，避免 pipe 因背压停在半路
  };

  res.end = function patchedEnd(chunk, ...rest) {
    if (!decide()) return origEnd(chunk, ...rest);
    if (chunk != null) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, rest[0] || "utf8");
      chunks.push(buf);
    }
    const body = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    chunks.length = 0;

    /* 攒齐了才知道真实体积 —— 上面 decide() 只能看到 Content-Length，
       而分块传输（无 Content-Length）的响应在那一刻还不知道会多大。
       这里补一道：太小的就放弃压缩，省得白搭 CPU 还可能越压越大。
       此时仍未写过任何字节，撤掉头部还来得及。 */
    if (body.length < COMPRESS_MIN_BYTES) {
      res.removeHeader("Content-Encoding");
      res.setHeader("Content-Length", body.length);
      origWrite(body);
      return origEnd();
    }

    zlib.gzip(body, (error, zipped) => {
      /* 到这里为止一个字节都还没真正发出去（走压缩分支时 res.write 只攒不写），
         所以下面仍然可以安全地改头部。 */
      if (error) {
        /* 压缩失败必须回退到未压缩原文 ——
           宁可多花流量，也不能让用户看到打不开的页面。 */
        res.removeHeader("Content-Encoding");
        res.setHeader("Content-Length", body.length);
        origWrite(body);
        return origEnd();
      }
      res.setHeader("Content-Length", zipped.length);
      origWrite(zipped);
      origEnd();
    });
    return true;
  };

  next();
});

app.use(express.json({ limit: CONFIG.MAX_JSON_BYTES }));

/* ========== 请求日志（生产只记录错误与慢请求，避免刷爆磁盘） ========== */
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on("finish", () => {
    const ms = Date.now() - startedAt;
    const isStatic = /\.(css|js|json|svg|png|ico|webp|woff2?)$/.test(req.path);
    if (CONFIG.IS_PROD && res.statusCode < 400 && isStatic) return;
    if (CONFIG.IS_PROD && res.statusCode < 400 && ms < 1000) return;
    console.log(`[http] ${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
  });
  next();
});

/* ========== 静态资源 ==========
 *
 * 缓存策略分三类，核心矛盾是「刷新要快」与「更新要立刻生效」：
 *
 *  · HTML —— 必须 no-cache。它是入口，一旦被强缓存住，
 *    改完前端用户刷新还是旧页面，排查起来极易误判成「没生效」。
 *
 *  · CSS / JS —— 用 ETag 协商缓存（no-cache + ETag）。
 *    这里**不能**沿用旧写法 maxAge: 0 —— 那会同时下发
 *    `Cache-Control: public, max-age=0`，浏览器对它的处理是
 *    「每次都要回源问一遍」。资源没变时虽然能拿 304，
 *    但每个文件都要花掉一个完整 RTT；手机在移动网络下 RTT 动辄 100~300ms，
 *    四个资源串起来就是零点几秒到一秒的纯等待 —— 这正是
 *    「电脑端很快、手机端刷新要好几秒」里除了体积之外的第二大来源。
 *    改成 no-cache + ETag 后，浏览器每次仍会校验，
 *    但响应是空 body 的 304，且可被复用连接，代价远小于重下 254KB。
 *
 *  · 图片 / 字体等带指纹的二进制 —— 长缓存，这类内容几乎不变。
 *
 * ── 补充（#7）：给三个大资源加「版本号 + 长效缓存」 ──
 *
 * 上面的 no-cache + ETag 已经把「重下 254KB」降成了「一次 304」，
 * 但**每个文件仍然各占一个 RTT**。手机在移动网络下 RTT 动辄 100~300ms，
 * 三个资源串起来就是一次实打实的等待。
 *
 * 所以启动时按文件的 size + mtime 算一个版本号，注入 index.html 的资源引用
 * （app.js → app.js?v=xxx）。带版本号的请求走「一年长缓存 + immutable」，
 * 浏览器之后**一次都不会再问**；不带版本号的（直接打开文件调试）仍走协商缓存，
 * 保证手工调试时不会拿到陈旧内容。
 *
 * 为什么用 size+mtime 而不是内容哈希：三个文件几百 KB，读一遍算哈希也就几毫秒，
 * 但 size+mtime 已经足够判断「变了没有」，而且不必把内容读进内存。
 * 哈希那点严谨性换不来实际收益。
 */
const ASSET_FILES = ["app.js", "styles.css", "relay-client.js"];
const ASSET_VERSION = (() => {
  const parts = ASSET_FILES.map((name) => {
    try {
      const st = fs.statSync(path.join(__dirname, "public", name));
      return `${name}:${st.size}:${Math.round(st.mtimeMs)}`;
    } catch {
      return `${name}:missing`;
    }
  });
  return crypto.createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 12);
})();

/* 读首页并注入资源版本号。
   ⚠️ 生产环境把结果缓存在内存里（启动时读一次），开发环境**每次重读** ——
   否则改完 index.html 必须重启服务才能看到，调试时极容易误判成
   「我改了怎么没生效」。这个坑真踩过：加了缓存之后改 HTML 完全没反应。 */
function buildIndexHtml() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8");
    const out = raw.replace(
      /(src|href)="\.?\/(app\.js|styles\.css|relay-client\.js)"/g,
      (_m, attr, file) => `${attr}="./${file}?v=${ASSET_VERSION}"`
    );
    if (!/\?v=/.test(out)) {
      /* 注入失败必须吵一声：静默失效的话，表现只是「缓存没生效」，
         没有任何报错，极难察觉。 */
      console.warn("[static] ⚠ index.html 里没有找到可注入版本号的资源引用，长缓存不会生效");
    }
    return out;
  } catch (err) {
    console.error("[static] 读取 index.html 失败：", err.message);
    return null;
  }
}
const INDEX_HTML = CONFIG.IS_PROD ? buildIndexHtml() : null;

/* 带版本号的静态资源：一年长缓存。
   ⚠️ 必须注册在 express.static **之前** —— 否则静态中间件会先把文件发出去，
   根本轮不到这里，表现为「路由写了但没生效」。 */
app.get(/^\/(?:app\.js|styles\.css|relay-client\.js)$/, (req, res, next) => {
  if (!req.query.v) return next();   // 没带版本号 → 交给 static 走协商缓存
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.sendFile(path.join(__dirname, "public", req.path));
});

app.use(
  express.static(path.join(__dirname, "public"), {
    etag: true,
    lastModified: true,
    /* 关掉 index：首页由下面的路由发，因为要注入资源版本号 */
    index: false,
    /* 交给 setHeaders 逐类型设置，这里不写死全局值 */
    setHeaders: (res, filePath) => {
      const lower = filePath.toLowerCase();
      if (lower.endsWith(".html")) {
        /* 入口文件绝不缓存，保证前端更新后立刻生效 */
        res.setHeader("Cache-Control", "no-cache, must-revalidate");
      } else if (/\.(css|js|mjs)$/.test(lower)) {
        /* 协商缓存：必须回源校验，但校验通过就走 304（空 body） */
        res.setHeader("Cache-Control", "no-cache");
      } else {
        res.setHeader("Cache-Control", "public, max-age=86400");
      }
    },
  })
);

/* ========== 鉴权 ========== */
function authMiddleware(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = store.authByToken(token);
  if (!user) return res.status(401).json({ error: "登录状态已失效，请重新登录" });
  req.user = user;
  req.token = token;
  next();
}

/* ========== 限流：登录/注册防爆破 ========== */
/**
 * 为什么带 skipSuccessfulRequests：
 *   默认情况下成功的登录也计入配额，于是自动化测试跑几轮、
 *   或者用户自己反复登录几次之后，本机浏览器会被自己锁 10 分钟，
 *   报「尝试过于频繁，请稍后再试」——防的是爆破，却把正常用户挡在门外。
 *   开启后只统计失败次数，爆破防护依然有效（失败 40 次照样锁）。
 *
 * 为什么不用「放行本机请求」来救测试：
 *   测试脚本会故意用错误密码验证 401 分支（每轮 2 次失败登录），
 *   跑十几轮就把 40 次配额耗光，只能干等 10 分钟。
 *   但把本机请求整个放行是错的 —— 实测那样之后，
 *   本机可以无限次试错密码（50 次全返回 401，一次 429 都没有），
 *   等于开了一条本地爆破通道。防护不能为了测试而削弱。
 *   正确做法是给测试一个显式的重置入口（见下面的 /api/testing/reset-limits），
 *   仅开发环境可用，生产环境直接 404。
 */

const authLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 40,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "尝试过于频繁，请稍后再试" },
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "请求过于频繁，请稍后再试" },
});

/* ========== WS 地址推导：优先 PUBLIC_URL，否则按当前请求 Host 动态生成 ========== */
function resolveWsUrl(req) {
  if (CONFIG.PUBLIC_URL) return CONFIG.PUBLIC_URL;
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const isSecure = forwardedProto ? forwardedProto === "https" : req.secure;
  const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${CONFIG.HTTP_PORT}`;
  return `${isSecure ? "wss" : "ws"}://${host}${CONFIG.WS_PATH}`;
}

/* ==============================
   REST API
   ============================== */

/* --- 注册 --- */
app.post("/api/auth/register", authLimiter, (req, res) => {
  if (!CONFIG.ALLOW_REGISTER) return res.status(403).json({ error: "当前服务器已关闭注册" });

  const { username, password, displayName } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    return res.status(400).json({ error: "用户名和密码不能为空" });
  }
  const name = username.trim();
  /* 只说明「格式不对」，不把校验规则原样贴出来 —— 和头像那条同一个原则：
     服务端的白名单没必要主动公开。本项目的注册入口默认是关闭的
     （ALLOW_REGISTER=false），所以这条提示几乎不会被真人看到。 */
  if (!/^[A-Za-z0-9_.-]{2,32}$/.test(name)) {
    return res.status(400).json({ error: "用户名格式不正确" });
  }
  if (password.length < 6) return res.status(400).json({ error: "密码至少 6 位" });
  if (password.length > 128) return res.status(400).json({ error: "密码过长" });

  const result = store.register(name, password, (displayName || "").toString().trim().slice(0, 32));
  if (!result.ok) return res.status(409).json({ error: result.reason });

  /* 注册后直接签发令牌：省掉前端「注册成功再登录一次」的往返。
     密码刚由用户提供且已通过校验，这里不必再走一遍 bcrypt 比对。 */
  const session = store.login(name, password);
  if (!session.ok) {
    // 理论上不会发生；真出现则仅返回用户信息，让前端回退到手动登录
    return res.status(201).json({ user: result.user, wsUrl: resolveWsUrl(req), iceServers: CONFIG.ICE_SERVERS });
  }
  res.status(201).json({
    token: session.token,
    user: session.user,
    wsUrl: resolveWsUrl(req),
    iceServers: CONFIG.ICE_SERVERS,
  });
});

/* --- 登录 --- */
app.post("/api/auth/login", authLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "请填写用户名和密码" });
  }
  const result = store.login(username.trim(), password);
  if (!result.ok) return res.status(401).json({ error: result.reason });
  res.json({ token: result.token, user: result.user, wsUrl: resolveWsUrl(req), iceServers: CONFIG.ICE_SERVERS });
});

/* --- 退出登录：吊销当前 token --- */
app.post("/api/auth/logout", authMiddleware, (req, res) => {
  store.logout(req.token);
  res.json({ ok: true });
});

/* --- 当前用户 --- */
app.get("/api/me", authMiddleware, (req, res) => {
  res.json({ user: store.getUser(req.user.id), wsUrl: resolveWsUrl(req), iceServers: CONFIG.ICE_SERVERS });
});

/* --- 更新资料（昵称 / 签名 / 头像色） --- */
/* --- Web Push：让「应用不在前台」时也能收到来电提醒 ---
 *
 * 订阅流程：
 *   1. 前端 GET /api/push/key 拿 VAPID 公钥
 *   2. pushManager.subscribe({ applicationServerKey: 公钥 }) 拿到订阅
 *   3. POST /api/push/subscribe 把订阅交给服务端存下来
 * 之后对方离线（页面被冻结或关掉）时，服务端就能通过推送服务
 * 把提醒送到系统通知栏 —— 那是页面内任何手段都够不到的场景。
 */
app.get("/api/push/key", apiLimiter, authMiddleware, (req, res) => {
  res.json({ available: push.isAvailable(), key: push.getPublicKey() });
});

app.post("/api/push/subscribe", apiLimiter, authMiddleware, (req, res) => {
  /* ⚠️ 必须整段 try/catch。
     Express 4 **不会**捕获同步处理器里抛出的异常 —— 它会把请求挂住、
     进程崩掉，而 nginx 那边只看到一个 502（上游无响应）。
     实测踩过：VAPID 生成或 sqlite 写入出问题时，
     前端只看到 502，服务端日志里也只是一句栈，很难联想到 push。 */
  try {
    if (!push.isAvailable()) return res.status(503).json({ error: "服务端未启用 Web Push" });
    if (!push.saveSubscription(req.user.id, req.body || {})) {
      return res.status(400).json({ error: "订阅信息不完整" });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("[push] 订阅保存失败", error);
    res.status(500).json({ error: "订阅保存失败" });
  }
});

app.post("/api/push/unsubscribe", apiLimiter, authMiddleware, (req, res) => {
  const endpoint = String((req.body || {}).endpoint || "");
  if (endpoint) push.removeSubscription(endpoint);
  res.json({ ok: true });
});

app.patch("/api/me", apiLimiter, authMiddleware, (req, res) => {
  const { displayName, bio, avatarColor, username } = req.body || {};
  if (displayName !== undefined && (typeof displayName !== "string" || !displayName.trim())) {
    return res.status(400).json({ error: "昵称不能为空" });
  }
  /* 改用户名（#2）。它是登录账号，也是别人看到的 @ 名。
     限制字符集：用户名会被用在本机会话索引、@ 展示等地方，
     放开任意字符只会制造麻烦（空格、@、emoji 等）。 */
  if (username !== undefined) {
    const next = String(username).trim();
    if (next === "") return res.status(400).json({ error: "用户名不能为空" });
    const r = store.changeUsername(req.user.id, next);
    if (!r.ok) return res.status(400).json({ error: r.reason });
  }
  const result = store.updateProfile(req.user.id, { displayName, bio, avatarColor });
  if (!result.ok) return res.status(400).json({ error: result.reason });
  res.json({ user: result.user });
});

/* --- 上传头像（data URL，限制体积，避免塞爆数据库） ---
 *
 * 错误信息只说「哪里不对」，不列举「支持什么」。
 * 原先是「仅支持 PNG / JPG / WebP / GIF 图片」—— 这句话把服务端的
 * 白名单原样交了出去，等于附赠一份可用于试探上传绕过的格式清单。
 * 用户真正需要的只是「这个格式不行」，换一个再传就是。 */
app.post("/api/me/avatar", apiLimiter, authMiddleware, (req, res) => {
  const { avatar } = req.body || {};
  if (typeof avatar !== "string") return res.status(400).json({ error: "图片格式不正确" });
  if (avatar.length > 400_000) return res.status(413).json({ error: "图片过大" });
  if (avatar && !/^data:image\/(png|jpe?g|webp|gif);base64,/.test(avatar)) {
    return res.status(400).json({ error: "不支持该格式" });
  }
  const user = store.setAvatar(req.user.id, avatar);
  /* ⚠️ 改完必须**主动告诉好友**，否则对方要刷新页面才看得到新头像 ——
     这正是用户报的「头像对方无法同步看见」。
     只发给好友（不是全站在线用户）：头像是资料，不该泄露给陌生人。
     失败不影响本次请求的成败 —— 头像已经存进库了，对方下次拉列表
     自然会拿到；广播只是让它**立刻**生效。 */
  try {
    broadcastToFriends(req.user.id, {
      type: "profile-update",
      userId: req.user.id,
      /* 只带 avatar 一项 —— 前端拿到后只更新那一格头像，
         不碰昵称/备注/在线状态（那些各有自己的广播通道）。 */
      avatar: avatar || "",
    });
  } catch (error) {
    console.warn("[avatar] 好友广播失败", error?.message || error);
  }
  res.json({ user });
});

/* --- 修改密码 --- */
app.post("/api/me/password", authLimiter, authMiddleware, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (typeof oldPassword !== "string" || typeof newPassword !== "string") {
    return res.status(400).json({ error: "请填写原密码与新密码" });
  }
  if (newPassword.length < 6) return res.status(400).json({ error: "新密码至少 6 位" });
  const result = store.changePassword(req.user.id, oldPassword, newPassword);
  if (!result.ok) return res.status(400).json({ error: result.reason });
  res.json({ ok: true, message: "密码已更新，请重新登录" });
});

/* --- 好友列表（#13′：只返回**已是好友**的人） ---
 *
 * ⚠️ 这里原来是「返回除自己以外的所有注册用户」—— 于是任何人注册进来
 * 就能看到全站名单，等于把用户表公开了。对一个私密聊天应用来说，
 * 「谁在用」恰恰是最不该泄露的东西。
 *
 * 现在只返回 friendships 里 status='accepted' 的人。
 * **响应结构保持不变**，所以前端（把 /api/users 当好友列表用）零改动。
 */
app.get("/api/users", apiLimiter, authMiddleware, (req, res) => {
  const q = String(req.query.q || "").toLowerCase().slice(0, 64);
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 200, 1), 500);
  const onlineIds = new Set(store.getOnlineUserIds());
  const friendIds = new Set(store.getFriendIds(req.user.id));

  const users = store
    .getUserList()
    .filter((u) => friendIds.has(u.id))
    .filter((u) => !q || u.username.toLowerCase().includes(q) || (u.displayName || "").toLowerCase().includes(q))
    .slice(0, limit)
    .map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatar: u.avatar,
      bio: u.bio || "",
      avatarColor: u.avatarColor || "",
      code: u.code || "",
      online: onlineIds.has(u.id),
      /* 首次拉取好友列表时就带上真实状态，
         否则刷新页面后所有在线好友都先显示成「在线」，要等对方下一次
         切换状态才纠正过来。getStatus 内部会把未连接的统一成 offline。 */
      status: store.getStatus(u.id),
    }));

  res.json({ users, total: users.length });
});

/* --- 搜索用户（加好友用） ---
 * 只给「你可能想找的人」：查询串至少 2 个字符、结果硬上限 10 条。
 * **绝不返回全表** —— 那正是这个接口存在的意义。 */
app.get("/api/users/search", apiLimiter, authMiddleware, (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 64);
  const rows = store.searchUsers(req.user.id, q, 10);
  res.json({
    users: rows.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatar: u.avatar,
      bio: u.bio || "",
      avatarColor: u.avatarColor || "",
      code: u.code || "",
      relation: store.getRelation(req.user.id, u.id),
    })),
    /* 查询串太短时明确告诉前端「再多打一个字」，
       而不是静默返回空列表让人以为「查无此人」。 */
    tooShort: q.length > 0 && q.length < 2,
  });
});

/* --- 好友请求：待处理的 + 我发出的 --- */
app.get("/api/friends/requests", apiLimiter, authMiddleware, (req, res) => {
  res.json({
    incoming: store.getIncomingRequests(req.user.id),
    outgoing: store.getOutgoingRequests(req.user.id),
  });
});

/* --- 发起好友请求（按好友码或用户名精确查找） --- */
app.post("/api/friends/requests", apiLimiter, authMiddleware, (req, res) => {
  const query = String(req.body?.query || "").trim().slice(0, 64);
  if (!query) return res.status(400).json({ error: "请输入好友码或用户名" });

  const target = store.findByCodeOrUsername(req.user.id, query);
  if (!target) return res.status(404).json({ error: "没有找到这个人，请核对好友码或用户名" });

  const result = store.requestFriend(req.user.id, target.id);
  if (!result.ok) return res.status(409).json({ error: result.reason });

  /* ⚠️ 必须主动通知**对方**，否则请求是「静默到达」的：
     对方要自己想起来去点「加好友」才看得到，等于要人猜。
     实测就踩到了 —— 申请方以为发成功了，接收方完全不知道有这回事，
     卡在「我怎么同意」上。

     分两种情况：
       pending_out —— 刚发出请求，通知对方「有人加你」
       accepted    —— 对方之前发过请求，我这一下等于接受，双方都要知道 */
  const actor = store.getUser(req.user.id);
  if (result.status === "pending_out") {
    notify(target.id, { type: "friend-update", action: "request", from: req.user.id, user: actor });
  } else if (result.status === "accepted") {
    notify(target.id, { type: "friend-update", action: "accept", from: req.user.id, user: actor });
  }

  res.json({ ok: true, status: result.status, user: target });
});

/* --- 接受 / 拒绝好友请求 --- */
app.post("/api/friends/requests/:id/:action", apiLimiter, authMiddleware, (req, res) => {
  const { id, action } = req.params;
  if (action !== "accept" && action !== "reject") return res.status(400).json({ error: "未知操作" });
  const result = store.respondFriendRequest(req.user.id, id, action === "accept");
  if (!result.ok) return res.status(400).json({ error: result.reason });

  /* 主动通知**发起方**：他的请求被处理了。
     没有这一步，发起方要等下次刷新页面才会看到新好友 ——
     而用户的心理预期是「对方一点接受，我这边立刻出现」。
     对方不在线就丢掉，下次拉列表时自然会带上。 */
  notify(id, { type: "friend-update", action, from: req.user.id, user: store.getUser(req.user.id) });

  res.json({ ok: true, status: result.status });
});

/* --- 删除好友 --- */
app.delete("/api/friends/:id", apiLimiter, authMiddleware, (req, res) => {
  const result = store.removeFriend(req.user.id, req.params.id);
  if (!result.ok) return res.status(404).json({ error: "你们不是好友" });
  res.json({ ok: true });
});

/* --- 申请 WS 一次性票据（避免长期 token 出现在 URL / 日志） --- */
app.post("/api/ws-ticket", apiLimiter, authMiddleware, (req, res) => {
  res.json({ ticket: issueWsTicket(req.user.id), expiresIn: CONFIG.WS_TICKET_TTL_MS });
});

/* --- 健康检查 ---
 *
 * 这个端点是**未认证**的（监控要能匿名探活），所以生产环境下不能把内部细节吐出去：
 *
 *   onlineUsers —— 未登录就能读到在线用户的**用户名**。对「私密聊天」这种应用
 *                  等于把在线花名册公开出去；更要命的是它直接给出了
 *                  一批**确认存在的用户名**，省掉了攻击者猜账号那一步。
 *   dbPath      —— 泄漏服务器上的绝对路径（顺带暴露了部署目录结构）。
 *   env         —— 等于告诉对方当前运行模式。这一条尤其讽刺：
 *                  它正是「当前是开发模式 → 去试 /api/testing/reset-limits」的指路牌。
 *
 * 为什么保留 startedAt：lib-resolve-target.js 靠它识别「这个地址是不是栖息地服务」，
 * 去掉会让目标探测失效。status / users / online / uptimeSec 是监控真正需要的聚合值。 */
app.get("/api/health", (_req, res) => {
  const detail = store.debug();
  if (CONFIG.IS_PROD) {
    return res.json({
      status: "ok",
      startedAt: STARTED_AT,
      users: detail.users,
      online: detail.online,
      uptimeSec: detail.uptimeSec,
    });
  }
  res.json({ status: "ok", startedAt: STARTED_AT, ...detail });
});

/* --- 存活探针（供负载均衡/监控使用，极轻量） --- */
app.get("/healthz", (_req, res) => res.type("text/plain").send("ok"));

/* --- 测试辅助：重置限流配额（仅开发环境） ---
 * 测试脚本每轮会故意发 2 次错误密码以验证 401 分支，
 * 跑十几轮就会耗尽 40 次配额，然后只能干等 10 分钟。
 * 提供一个显式的重置入口，比「放行本机请求」安全得多 ——
 * 后者会让本机变成不受限的爆破通道。
 * 生产环境下这里直接 404，等于不存在。 */
app.post("/api/testing/reset-limits", (req, res) => {
  if (CONFIG.IS_PROD) return res.status(404).json({ error: "not found" });
  authLimiter.resetKey(req.ip);
  apiLimiter.resetKey(req.ip);
  res.json({ ok: true, reset: ["authLimiter", "apiLimiter"] });
});

/* --- 前端路由兜底：非 /api 的未知路径回落到首页 ---
 *
 * 首页由这里发、而不是 express.static（那边设了 index: false），
 * 因为要在启动时把资源版本号注入进去。INDEX_HTML 是启动时读好的字符串，
 * 这里只是 send 出去，不再读盘。 */
app.get(/^\/(?!api\/|healthz).*/, (req, res, next) => {
  if (req.path.includes(".")) return next();
  /* 生产用启动时缓存的那份；开发每次现读（改完 HTML 刷新即可见） */
  const html = INDEX_HTML || buildIndexHtml();
  if (html) {
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.type("html").send(html);
    return;
  }
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

/* --- 404 / 统一错误处理 --- */
app.use((req, res) => res.status(404).json({ error: "接口不存在" }));
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "请求体过大" });
  if (err instanceof SyntaxError) return res.status(400).json({ error: "请求格式错误" });
  console.error("[error]", err?.stack || err);
  res.status(500).json({ error: "服务器内部错误" });
});

/* ========== 启动 ========== */

/**
 * 有证书就走 https，否则退回 http。
 *
 * 这不是「可选的优化」，而是**端到端加密能否工作的前提**：
 * crypto.subtle 只在安全上下文（https / localhost）下存在。
 * 局域网用 http://<IP> 访问时它是 undefined，
 * 加密函数一调用就抛 TypeError，消息静默发不出去。
 * 所以只要不是 localhost 开发，都应该配上证书。
 */
/**
 * 把明文 HTTP 请求 302 到同域名、同端口的 https。
 *
 * 用 302 而不是 301：301 会被浏览器**永久缓存**，开发期换端口、换证书之后
 * 会一路跳去旧地址，排查起来非常费劲。
 */
function toHttpsRedirect(req, res) {
  const host = req.headers.host || `localhost:${CONFIG.HTTP_PORT}`;
  const target = `https://${host}${req.url || "/"}`;
  res.writeHead(302, {
    Location: target,
    "Cache-Control": "no-store",
    "Content-Type": "text/plain; charset=utf-8",
  });
  res.end(`302 跳转：${target}\n（本服务仅提供 HTTPS —— 端到端加密需要安全上下文）\n`);
}

/**
 * 在同一个端口上同时接受 HTTPS 与明文 HTTP。
 *
 * 为什么要绕这么一下：用户几乎一定会先输入 http://<IP>:3101，
 * 而只开 https 的服务收到明文握手时会直接断连，
 * 浏览器只给一句「无法访问此网站」，根本看不出是协议写错了。
 * **另开一个端口做跳转解决不了问题** —— 用户写错的是这个端口上的协议，不是端口本身。
 *
 * 原理：TLS 握手的首字节固定是 0x16（Handshake），
 * 明文 HTTP 请求行的首字节一定是方法名的大写字母（G/P/O/H/D…）。
 * 偷看一个字节就足以区分，然后把连接交给对应的服务器处理。
 */
function createProtocolMultiplexer(httpsServer, httpServer) {
  const listener = net.createServer((socket) => {
    socket.once("data", (chunk) => {
      if (!chunk || chunk.length === 0) {
        socket.destroy();
        return;
      }
      socket.pause();
      socket.unshift(chunk); // 把这个字节放回流里，交给下游服务器重新读
      const isTls = chunk[0] === 0x16;
      try {
        (isTls ? httpsServer : httpServer).emit("connection", socket);
      } catch {
        socket.destroy();
        return;
      }
      process.nextTick(() => socket.resume());
    });
    socket.on("error", () => socket.destroy());
  });
  return listener;
}

let server;         // 对外监听的 socket（启用 TLS 时是分流器）
let protocolTarget; // 真正承载业务的服务器 —— WebSocket 的 upgrade 挂在它身上

if (CONFIG.TLS_ENABLED) {
  let tlsOptions;
  try {
    tlsOptions = {
      cert: fs.readFileSync(CONFIG.TLS_CERT),
      key: fs.readFileSync(CONFIG.TLS_KEY),
    };
  } catch (err) {
    console.error(
      `\n[server] 读取 TLS 证书失败：${err.message}\n` +
      `         TLS_CERT=${CONFIG.TLS_CERT}\n` +
      `         TLS_KEY =${CONFIG.TLS_KEY}\n` +
      "         检查路径是否正确；或重新生成：npm run gen:cert\n"
    );
    process.exit(1);
  }
  /* 自签证书在手机上会先弹一次「不受信任」警告，
     让用户点「继续访问」即可 —— 这是自签证书的固有代价，
     浏览器仍会把它视为安全上下文，crypto.subtle 可正常使用。
     想彻底消除警告需用受信任证书（见 README 的域名与 HTTPS 一节）。 */
  const httpsServer = https.createServer(tlsOptions, app);
  const httpServer = http.createServer(toHttpsRedirect);
  server = createProtocolMultiplexer(httpsServer, httpServer);
  protocolTarget = httpsServer;
} else {
  server = http.createServer(app);
  protocolTarget = server;
}

const { wss, issueTicket: issueWsTicket, notify, broadcastToFriends } = createRelayServer(protocolTarget);

const SCHEME = CONFIG.TLS_ENABLED ? "https" : "http";
const WS_SCHEME = CONFIG.TLS_ENABLED ? "wss" : "ws";

server.listen(CONFIG.HTTP_PORT, CONFIG.HOST, () => {
  console.log("═══════════════════════════════════════");
  console.log("  栖息地 · 私密通讯中转服务");
  console.log(`  环境 : ${CONFIG.NODE_ENV}`);
  console.log(`  监听 : ${SCHEME}://${CONFIG.HOST}:${CONFIG.HTTP_PORT}`);
  console.log(`  WS   : ${CONFIG.PUBLIC_URL || `(按请求 Host 自动推导) ${CONFIG.WS_PATH}`}`);
  console.log(`  数据 : ${CONFIG.DB_PATH}`);
  if (CONFIG.TLS_ENABLED) {
    console.log(`  TLS  : 已启用（${path.basename(CONFIG.TLS_CERT)}）`);
    console.log(`  HTTP : 同端口明文访问自动 302 到 https`);
  } else {
    /* 这条提示很重要：http 下端到端加密会直接失效，
       但界面看不出异常（好友仍显示在线），只有发消息时才默默失败。 */
    console.log("  TLS  : 未启用 —— 仅 localhost 可用；");
    console.log("         局域网访问必须配证书，否则加密不可用（npm run gen:cert）");
  }
  console.log("═══════════════════════════════════════");

  /* TURN 连通性自检。刻意不 await：网络探测有超时，绝不能拖慢服务启动。
     结果会紧接着打进日志 —— 「配了 TURN 但端口没开」是个完全静默的故障，
     不在这里说清楚，就只能等用户报「通话连不上」时再猜。 */
  CONFIG.checkTurnReachability().catch((err) => console.warn("[config] TURN 自检失败：", err.message));
});

/* ========== 优雅退出 ========== */
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[server] 收到 ${signal}，正在优雅关闭...`);

  const forceExit = setTimeout(() => {
    console.warn("[server] 关闭超时，强制退出");
    process.exit(1);
  }, 10_000);
  forceExit.unref?.();

  for (const ws of wss.clients) {
    try { ws.close(1001, "server shutting down"); } catch { /* ignore */ }
  }
  wss.close(() => {
    server.close(() => {
      try { store.db.close(); } catch { /* ignore */ }
      clearTimeout(forceExit);
      console.log("[server] 已安全退出");
      process.exit(0);
    });
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM")); // pm2 / docker stop
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => console.error("[unhandledRejection]", reason));
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err?.stack || err);
  shutdown("uncaughtException");
});

module.exports = { app, server, wss };

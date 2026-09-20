/**
 * 加载性能验证（gzip 压缩 + 缓存策略 + 启动并发）
 *
 * 为什么要单独一个套件：
 *   「手机端刷新要好几秒、电脑端很快」这类问题几乎全部来自**传输体积**与
 *   **串行等待**，而这两项在功能测试里完全看不出来 —— 功能全对，只是慢。
 *   更麻烦的是它们会静默回归：把 gzip 中间件删掉、把 maxAge 改回 0，
 *   页面照样能跑，只有真实网络下才感觉得到。
 *   所以这里把三条约束固化成断言：
 *     1. 文本资源必须走 gzip（体积差 3~4 倍，是手机上最大的一笔开销）；
 *     2. 静态资源必须可协商缓存（每个文件一个 RTT 的代价手机端特别贵）；
 *     3. 启动时的独立请求必须并发发起，而不是串行 await。
 *
 * 这个脚本**不需要服务在跑**：压缩与缓存策略从源码断言，
 * 启动并发从 app.js 的结构断言，避免测试依赖运行时环境。
 *
 * 用法：node verify-load-performance.js
 */

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");

let passed = 0;
let failed = 0;

function check(label, ok, detail = "") {
  if (ok) { passed += 1; console.log(`   ✓ ${label}${detail ? `  ${detail}` : ""}`); }
  else { failed += 1; console.log(`   ✗ ${label}${detail ? `  ${detail}` : ""}`); }
}

const serverSource = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const appSource = fs.readFileSync(path.join(PUBLIC_DIR, "app.js"), "utf8");
const html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");

/* 与 server.js 的 COMPRESS_MIN_BYTES 保持一致；
   若改了那边而忘了这边，这条断言会立刻失效 —— 这正是我们想要的效果。 */
const COMPRESS_MIN_BYTES = 1024;

console.log("\n═══ 加载性能验证（压缩 / 缓存 / 并发）═══\n");

console.log("1. 静态资源体积基线");
const assets = ["app.js", "styles.css", "index.html", "relay-client.js"];
let rawTotal = 0;
let gzipTotal = 0;
const sizes = [];
for (const name of assets) {
  const buf = fs.readFileSync(path.join(PUBLIC_DIR, name));
  const gz = zlib.gzipSync(buf, { level: 9 });
  rawTotal += buf.length;
  gzipTotal += gz.length;
  sizes.push([name, buf.length, gz.length]);
}
for (const [name, raw, gz] of sizes) {
  console.log(`     ${name.padEnd(16)} ${(raw / 1024).toFixed(0).padStart(4)} KB → ${(gz / 1024).toFixed(0).padStart(3)} KB`);
}
console.log(`     ${"合计".padEnd(15)} ${(rawTotal / 1024).toFixed(0).padStart(4)} KB → ${(gzipTotal / 1024).toFixed(0).padStart(3)} KB\n`);
check("首屏纯文本资源确实超过 200KB（压缩是必要的）", rawTotal > 200 * 1024, `${(rawTotal / 1024).toFixed(0)} KB`);
check("gzip 压缩比达到 3 倍以上", rawTotal / gzipTotal >= 3,
  `${(rawTotal / gzipTotal).toFixed(1)} 倍`);

console.log("\n2. 服务端 gzip 压缩");
check("引入了 zlib（无新增第三方依赖）", /require\(["']zlib["']\)/.test(serverSource));
check("声明了可压缩类型白名单", serverSource.includes("COMPRESSIBLE"));
check("白名单覆盖 text/* 与 application/javascript", /text\\\/[\s\S]{0,120}application\\\/\(\?:javascript/.test(serverSource) || serverSource.includes("application\\/(?:javascript"));
check("只压缩文本类，不碰图片视频", /COMPRESSIBLE\.test\(type\)/.test(serverSource));
check("设置了最小压缩阈值（小响应不压缩）", serverSource.includes("COMPRESS_MIN_BYTES"));
check("按 Accept-Encoding 判断是否支持 gzip", /headers\[["']accept-encoding["']\]/.test(serverSource));
check("设置 Content-Encoding: gzip", serverSource.includes('"Content-Encoding", "gzip"'));
/* Vary 缺失会让代理把 gzip 版本发给不支持压缩的客户端，表现为乱码 */
check("设置了 Vary: Accept-Encoding", serverSource.includes('"Vary", "Accept-Encoding"'));
/* 压缩失败必须回退原文，否则一个 zlib 错误就是整页白屏 */
check("压缩失败回退到未压缩原文", /if \(error\) \{[\s\S]{0,300}removeHeader\("Content-Encoding"\)[\s\S]{0,160}origWrite\(body\)/.test(serverSource));
check("HEAD 请求不压缩（无 body）", /req\.method === "HEAD"/.test(serverSource));

console.log("\n2b. 两个真实踩过的坑（必须有对应防护）");
/* 坑一：流式 zlib 的背压死锁。
   res.write 若把 zip.write() 的返回值当成交给 pipe 的结果，
   pipe 会在 64KB 处暂停等 res 的 drain，而 socket 从未背压过 →
   响应永远不结束（实测 status=200、收到 65546 字节后挂起）。
   现在的写法是「先攒后压」，res.write 恒返回 true，从根上绕开背压。 */
{
  /* 按「函数边界」切片而不是按固定字符数 —— 固定窗口会随注释长短
     莫名其妙地失效，报出来的错也和真实原因无关。 */
  const start = serverSource.indexOf("res.write = function");
  const stop = serverSource.indexOf("res.end = function");
  const writeBody = start !== -1 && stop > start ? serverSource.slice(start, stop) : "";
  check("res.write 恒返回 true（不把 zlib 背压交给 pipe）",
    /return true;/.test(writeBody) && !/return\s+\w+\.write\(/.test(writeBody),
    writeBody ? "" : "未能定位 res.write 的改写位置");
}
check("不再使用流式 zlib.createGzip", !serverSource.includes("createGzip"));
check("设置了攒缓冲上限（防内存吃穿）", serverSource.includes("COMPRESS_MAX_BUFFER"));
/* 坑二：只有 Content-Length 已知时才能提前判断体积；
   分块传输的响应必须等攒齐后再补判一次，否则 2 字节的响应也会被压。 */
check("攒齐后按真实体积复判（小响应不白压）",
  /body\.length < COMPRESS_MIN_BYTES/.test(serverSource));
check("304 不参与压缩", /statusCode === 304/.test(serverSource));
check("压缩中间件注册在 express.json 之前", serverSource.indexOf("Content-Encoding\", \"gzip") < serverSource.indexOf("express.json("));

console.log("\n3. 静态资源缓存策略");
/* 旧的 maxAge: 0 会下发 max-age=0，浏览器每个文件都要回源问一遍；
   手机 RTT 高，四个文件串起来就是肉眼可见的等待。 */
check("不再使用 maxAge: 0（会强制每次回源）", !/maxAge:\s*CONFIG\.IS_PROD \? "1h" : 0/.test(serverSource));
check("HTML 明确 no-cache（保证更新立刻生效）", /endsWith\(["']\.html["']\)[\s\S]{0,160}no-cache/.test(serverSource));
check("CSS/JS 使用协商缓存", /\.\(css\|js\|mjs\)[\s\S]{0,160}no-cache/.test(serverSource));
check("ETag 已开启（协商缓存的前提）", /etag:\s*true/.test(serverSource));
check("二进制资源长缓存", /public, max-age=86400/.test(serverSource));
check("逐类型下发 Cache-Control（setHeaders 生效）", serverSource.includes("setHeaders"));

console.log("\n4. 首屏启动并发");
/* /api/me 与「本机保险库初始化」互不依赖，串行 await 会让手机多等一个 RTT */
check("保险库初始化被抽成 Promise 并发执行", /const vaultReady = \(async \(\) => \{/.test(appSource));
check("登录态检查不再等保险库完成才开始", /const vaultReady = [\s\S]{0,700}const token = getToken\(\);[\s\S]{0,200}await api\("\/api\/me"/.test(appSource));
/* 关键位置：必须**在 showApp 之前**等保险库就绪。
   只在末尾（错误分支）await 是不够的 —— 自动登录走的是提前 return 的分支，
   那条路径上不 await 就会让首屏渲染时历史消息还没恢复出来。
   ⚠️ 窗口放宽到 600 字符：vaultReady 和 showApp 之间现在还夹着
   「等好友列表 + 按 serverId 重挂会话键」两步（用户名可改之后必须做的），
   200 字符装不下 —— 但「先 await vaultReady 再 showApp」这个顺序没变。 */
check("进入界面之前会 await vaultReady（保证历史消息可读）",
  /await vaultReady;[\s\S]{0,600}?await showApp\(/.test(appSource),
  "必须在 showApp 之前 await，否则自动登录路径读不到历史消息");
check("connectRelay 单独成函数", /async function connectRelay\(\)/.test(appSource));
/* 好友列表与 WS 握手互不依赖，串起来就多付一次握手时间 */
check("中继连接与好友列表并行发起", /friendsReady = api\("\/api\/users"[\s\S]{0,600}connectRelay\(\);[\s\S]{0,80}await friendsReady;/.test(appSource));
/* 连接必须**先于**好友列表发起（2026-09 修「连接要等一整个 RTT」时反转的设计）。
   需要 serverId → 会话键映射的回调自己兜底：列表没就绪才 await friendsReady，
   就绪时同步走，零额外开销。若 connectRelay 一进来就 await friendsReady，
   说明有人把串行等待改回来了。 */
check("connectRelay 立即建连，不等好友列表", (() => {
  const start = appSource.indexOf("async function connectRelay()");
  if (start === -1) return false;
  const body = appSource.slice(start, appSource.indexOf("relay = new RelayClient", start));
  return body !== "" && !/await friendsReady/.test(body);
})());
check("需要好友映射的回调有「未就绪才等待」的兜底",
  /if \(!friends\.length\) await friendsReady;/.test(appSource));
check("friendsReady 是共享 Promise 而非局部变量", /let friendsReady = Promise\.resolve\(\)/.test(appSource));

console.log("\n5. 阻塞渲染的资源");
/* 两个 script 都在 body 末尾，不阻塞首屏；如果跑到 head 里就白屏等下载 */
const headEnd = html.indexOf("</head>");
const firstScript = html.indexOf("<script");
check("脚本位于 </head> 之后（不阻塞解析）", firstScript > headEnd,
  firstScript > headEnd ? "" : "脚本出现在 head 里，会阻塞首屏");
check("CSS 在 head 中（避免样式闪烁）", html.indexOf("styles.css") < headEnd);
check("脚本无 defer/async 需求（已在末尾，按序执行）", !/<script[^>]+src="\.\/app\.js"[^>]*\b(?:defer|async)\b/.test(html));

console.log("\n6. 未引入构建产物依赖（保持零依赖压缩方案）");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
check("未新增 compression 依赖", !pkg.dependencies?.compression, "用内置 zlib 而非第三方中间件");

console.log(`\n═══ 加载性能验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
process.exit(failed === 0 ? 0 : 1);

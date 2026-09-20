/**
 * 测试基础设施自检。
 *
 * 这个脚本防的不是业务 bug，而是「测试脚本自己坏了」这一类问题——
 * 它们比真 bug 更隐蔽，因为症状表现为「功能失败」，
 * 于是很容易对着一个假故障排查半天。
 *
 * 已踩过的坑（每条对应下面一组断言）：
 *   1. 各脚本写死不同端口（3000 / 3090 / 3010），服务端实际在 3101。
 *      结果脚本连到 3000 上无关的 Web 站点做 JSON 断言，报一堆假失败。
 *   2. 测试账号自清理用 hostname 判断「是否本机」，
 *      但我们是通过局域网 IP 连的本机服务，被误判成远端而跳过清理，
 *      每跑一次就攒两个脏账号，用户在好友列表里看到一堆「测试甲/测试乙」。
 *   3. 登录限流把成功登录也计入配额，自动化测试跑几轮后
 *      本机浏览器被自己锁 10 分钟，报「尝试过于频繁」。
 *
 * 用法：node verify-test-infra.js
 */
const fs = require("fs");
const path = require("path");
const { resolveTarget, listeningPorts } = require("./lib-resolve-target");

let pass = 0, fail = 0;
const check = (n, ok, d) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${n}${d ? "  " + d : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${n}${d ? "  " + d : ""}`); fail++; }
};

const read = (f) => fs.readFileSync(path.join(__dirname, f), "utf8");

/**
 * 去掉注释，但**不能碰字符串字面量里的内容**。
 *
 * 踩过的坑（很隐蔽）：早先的实现用两条正则分别剥离块注释与行注释，
 * 其中「行注释」那条会把**字符串里的双斜杠**当成注释起点 ——
 * 而 `http://` 拼接主机名的地址里正好含双斜杠，
 * 于是整行从 `http:` 之后被全部删掉，端口号自然也就"看不见"了。
 *
 * 后果：下面「脚本未写死端口」的断言**永远通过**，
 * 哪怕真的写死了端口。这就是「自检脚本给出虚假安全感」的第二次复发
 * （第一次是手工维护文件清单漏扫三个文件）。
 * 现在按字符状态机走：进字符串就原样保留，只在代码区剥离注释。
 */
function stripComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  let state = "code"; // code | line | block | single | double | template
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (state === "code") {
      if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
      if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
      if (c === "'") { state = "single"; out += c; i++; continue; }
      if (c === '"') { state = "double"; out += c; i++; continue; }
      if (c === "`") { state = "template"; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === "line") {
      if (c === "\n") { state = "code"; out += c; }
      i++; continue;
    }
    if (state === "block") {
      if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
      /* 块注释里的换行要保留，否则行号会错位 */
      if (c === "\n") out += c;
      i++; continue;
    }
    /* 字符串内部：原样保留，处理转义 */
    if (c === "\\") { out += c + (next ?? ""); i += 2; continue; }
    if ((state === "single" && c === "'") ||
        (state === "double" && c === '"') ||
        (state === "template" && c === "`")) {
      state = "code";
    }
    out += c; i++;
  }
  return out;
}

/*
 * 自动发现所有「会连服务端」的脚本，而不是手工维护一份列表。
 *
 * 教训：第一版这里硬编码了 6 个文件名，结果漏掉 prep-accounts.js(3060)、
 * verify-frontend.js(3010)、ecosystem.config.js(3000) 三处写死端口——
 * 自检脚本本身给了虚假的安全感，比没有自检更危险。
 */
function discoverScripts() {
  return fs.readdirSync(__dirname)
    .filter((f) => /\.(js|bat)$/.test(f))
    .filter((f) => !/^(lib-|verify-test-infra)/.test(f)) // 解析器自身豁免
    .filter((f) => !/^ecosystem\.config\.js$/.test(f))   // 单独检查，见下
    .sort();
}

const SCRIPTS = discoverScripts();

(async () => {
  console.log(`\n═══ 测试基础设施自检 ═══\n`);

  /* ── 1. 不再有写死的端口 ── */
  console.log("1. 端口写死问题（历史坑 #1）");
  const EXPECTED_PORT = process.env.PORT || "3101";
  for (const f of SCRIPTS) {
    /* 豁免要在**剥离注释之前**判断：标记写在行尾，
       而该行本身含 URL（里面有双斜杠），stripComments 会把标记一起吃掉。
       顺序反了就会「标了也没用」，还查不出原因。 */
    const raw = read(f);
    const keptLines = raw.split("\n").filter((l) => !/port-check:\s*fixture/.test(l));
    const src = stripComments(keptLines.join("\n"));

    /* 找出所有出现的端口号。bat 脚本里的端口用于 echo 提示文案，
       需要与实际一致而不是禁止出现，所以单独归类。

       关键：`:` 后面跟数字并不一定是端口 —— `rsa:2048`（openssl 密钥长度）、
       `RSA:4096` 这类都会误报。误报会让检查失去可信度，
       一旦习惯了「这条总是红的」，真出问题时也会被忽略。
       所以这里要求冒号前的词看起来像主机名/IP（含点、localhost、方括号），
       而不是任意标识符。

       夹具豁免：jsdom 需要把页面放到某个 URL 才能复刻场景，
       这类行标注 `port-check: fixture` 即跳过 ——
       主动标注比放宽规则好，因为放宽之后真写死端口也就查不出来了。 */
    const hostLike = /(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+(?:\.[a-z0-9-]+)+):(\d{2,5})\b/gi;
    const barePort = /(?<![\w.:]):(\d{2,5})\b/g; // 形如 ":3101" 且前面不是字母数字
    const hits = [
      ...[...src.matchAll(hostLike)].map((m) => m[1]),
      ...[...src.matchAll(barePort)].map((m) => m[1]),
    ].filter((p) => Number(p) >= 1024 && Number(p) <= 65535);
    const unique = [...new Set(hits)];
    const wrong = unique.filter((p) => p !== EXPECTED_PORT);
    if (f.endsWith(".bat")) {
      /* .bat 只允许出现「正确的端口」，不允许出现其他端口号 */
      check(`${f} 端口文案与实际一致`, wrong.length === 0,
        wrong.length ? `出现 ${wrong.join(", ")}，应为 ${EXPECTED_PORT}` : `:${EXPECTED_PORT}`);
    } else {
      check(`${f} 未写死端口`, unique.length === 0,
        unique.length ? `发现 ${unique.join(", ")}` : "");
    }
  }

  /* ── 1b. 额外确认发现的脚本数量合理 ── */
  check("自动发现的脚本数 ≥ 6（确认没漏扫）", SCRIPTS.length >= 6,
    `发现 ${SCRIPTS.length} 个：${SCRIPTS.join(", ")}`);

  /* ── 2. 统一走 lib-resolve-target ── */
  console.log("\n2. 目标地址统一解析");
  const relaySrc = stripComments(read("test-relay.js"));
  const lanSrc = stripComments(read("verify-lan.js"));
  check("test-relay.js 使用共享解析模块", /require\(["']\.\/lib-resolve-target["']\)/.test(relaySrc), "");
  check("verify-lan.js 使用共享解析模块", /require\(["']\.\/lib-resolve-target["']\)/.test(lanSrc), "");
  check("lib-resolve-target.js 存在", fs.existsSync(path.join(__dirname, "lib-resolve-target.js")), "");

  /* ── 3. 探测逻辑真的能识别本项目服务 ── */
  console.log("\n3. 地址自动探测");
  const target = await resolveTarget();
  check("解析出目标地址", !!target.base, target.base);
  check("目标端口在本机监听中",
    listeningPorts().includes(Number(target.port)),
    `port=${target.port}`);
  check("目标不是 3000（避开无关站点）", target.port !== "3000",
    `实际 ${target.port}`);
  const health = await fetch(`${target.base}/healthz`).then((r) => r.text()).catch(() => "");
  check("/healthz 探针返回 ok（确认是本项目服务）", health.trim() === "ok", `"${health.trim()}"`);
  check("HOST 默认落在局域网地址（非回环）",
    !/^(localhost|127\.0\.0\.1)$/.test(target.host),
    target.host);

  /* ── 4. 清理逻辑不依赖 hostname（历史坑 #2） ── */
  console.log("\n4. 测试账号自清理（历史坑 #2）");
  const cleanupBody = relaySrc.slice(relaySrc.indexOf("function cleanupTestUsers"));
  check("清理逻辑不再用 BASE 的 hostname 判断本地",
    !/isLocal\s*=\s*\/\^https\?/.test(cleanupBody), "");
  check("清理逻辑改为检查数据库文件是否存在",
    /existsSync\(CONFIG\.DB_PATH\)/.test(cleanupBody), "");
  check("测试结束会调用清理", /cleanupTestUsers\(userA, userB\)/.test(relaySrc), "");

  /* 每个 verify-*.js 套件都会往正式库里注册账号。
     只要有套件自造了不在 TEST_PATTERNS 里的名字，它跑崩一次就会永久留在库里、
     出现在每个登录用户的好友列表上 —— status_sync_* / prefs_feat_* 就是这么来的。
     只查 **register**（登录已有账号不留残留，alice / bob 不算违规）。 */
  const { TEST_PATTERNS } = require("./cleanup-test-users.js");
  check("清理脚本的规则可被复用（作为唯一真源导出）",
    Array.isArray(TEST_PATTERNS) && TEST_PATTERNS.length > 0, "");
  const suiteFiles = fs.readdirSync(__dirname)
    .filter((f) => /^verify-.*\.js$/.test(f) && f !== "verify-test-infra.js")
    .concat(["test-relay.js", "demo-chat.js"]);
  const offenders = [];
  for (const f of suiteFiles) {
    const src = read(f);
    /* 先把 `const USER_A = "xxx"` 这类常量收进表，供下面按标识符回查 */
    const consts = {};
    for (const m of src.matchAll(/const\s+([A-Z][A-Z0-9_]*)\s*=\s*[`'"]([^`'"]+)[`'"]/g)) {
      consts[m[1]] = m[2];
    }
    /* 注册点可能是直接 api(...)，也可能是 ensureAccount(USER_A, ...) 这类
       辅助函数 —— 后者的 `username` 只是形参，字面量在**调用点**上。
       所以要先找出「函数体里含 register」的辅助函数，再回溯它的调用点。 */
    const helpers = new Set();
    for (const m of src.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g)) {
      if (src.slice(m.index, m.index + 800).includes("/api/auth/register")) helpers.add(m[1]);
    }
    const callSites = [
      ...src.matchAll(/\/api\/auth\/register[^{]*\{[\s\S]{0,200}?username:\s*(?:`([^`]*)`|"([^"]*)"|'([^']*)'|([A-Za-z_$][\w$]*))/g),
    ];
    for (const h of helpers) {
      const re = new RegExp(`\\b${h}\\(\\s*(?:\`([^\`]*)\`|"([^"]*)"|'([^']*)'|([A-Za-z_$][\\w$]*))`, "g");
      callSites.push(...src.matchAll(re));
    }
    for (const m of callSites) {
      const raw = m[1] ?? m[2] ?? m[3] ?? consts[m[4]];
      if (!raw) continue;
      /* 模板串里的 ${...} 换成字母占位符再判定（t_a_${stamp} → t_a_x） */
      const name = raw.replace(/\$\{[^}]*\}/g, "x");
      /* 故意用非法用户名去撞校验的用例（"a b!"）建不出账号，不算残留风险 */
      if (/[^A-Za-z0-9_-]/.test(name)) continue;
      if (!TEST_PATTERNS.some((re) => re.test(name))) offenders.push(`${f}:${name}`);
    }
  }
  check("所有会注册账号的套件，账号名都能被清理脚本识别",
    offenders.length === 0, offenders.slice(0, 5).join(" "));
  /* demo-chat.js 也建账号，它同样不能按 hostname 判断要不要清理 */
  const demoSrc = read("demo-chat.js");
  check("demo-chat.js 的清理也不再依赖 hostname（历史坑 #2 同款）",
    !/isLocal\s*=\s*\/\^https\?/.test(demoSrc) && /existsSync\(CONFIG\.DB_PATH\)/.test(demoSrc), "");

  /* ── 5. 限流不误伤正常登录（历史坑 #3） ── */
  console.log("\n5. 登录限流不误伤（历史坑 #3）");
  const serverSrc = stripComments(read("server.js"));
  const authLimiterBlock = serverSrc.slice(
    serverSrc.indexOf("const authLimiter"),
    serverSrc.indexOf("const apiLimiter")
  );
  check("authLimiter 开启 skipSuccessfulRequests",
    /skipSuccessfulRequests:\s*true/.test(authLimiterBlock), "");
  check("authLimiter 仍保留失败次数上限（防爆破未被削弱）",
    /limit:\s*\d+/.test(authLimiterBlock) && /windowMs:/.test(authLimiterBlock), "");
  /* 曾经的错误修法：为了救测试而放行本机请求。
     实测那样会让本机无限次试错密码（50 次全 401，一次 429 都没有），
     等于开了一条本地爆破通道。必须确保没有回退到这个做法。 */
  check("没有为测试放行本机请求（那等于关掉防护）",
    !/skip:\s*\(req\)\s*=>.*isSelf/.test(authLimiterBlock) &&
    !/skip:\s*\(req\)\s*=>.*localhost/i.test(authLimiterBlock), "");

  /* ── 5b. 限流重置端点必须是开发环境专属 ── */
  console.log("\n5b. 限流重置端点的安全边界");
  const resetIdx = serverSrc.indexOf('app.post("/api/testing/reset-limits"');
  check("重置端点存在", resetIdx > -1, "");
  if (resetIdx > -1) {
    const block = serverSrc.slice(resetIdx, resetIdx + 300);
    check("重置端点在生产环境返回 404",
      /CONFIG\.IS_PROD/.test(block) && /404/.test(block), "");
    check("重置端点会同时重置 auth 与 api 两个限流器",
      /authLimiter\.resetKey/.test(block) && /apiLimiter\.resetKey/.test(block), "");
  }
  check("测试脚本开跑前会重置配额",
    /api\/testing\/reset-limits/.test(stripComments(read("test-relay.js"))), "");

  /* ── 6. 端口口径统一 ── */
  console.log("\n6. 端口口径一致性（历史坑 #1 的根因）");
  const envSrc = read(".env");
  const envPort = (envSrc.match(/^\s*PORT\s*=\s*(\d+)/m) || [])[1];
  check(".env 里 PORT 有明确值", !!envPort, `PORT=${envPort}`);
  check(`.env 的 PORT(${envPort}) 与服务实际监听一致`,
    envPort === target.port, `实际 ${target.port}`);
  const startBat = read("start.bat");
  check("start.bat 文案不再宣传 3000 端口",
    !/http:\/\/localhost:3000/.test(startBat), "");
  check("start.bat 文案端口与实际一致",
    startBat.includes(`:${target.port}`), `:${target.port}`);

  /* pm2 与防火墙脚本也要对齐，它们同样容易成为「唯一写错的一处」 */
  const eco = stripComments(read("ecosystem.config.js"));
  const ecoPort = (eco.match(/PORT:\s*(\d+)/) || [])[1];
  check("ecosystem.config.js 的 PORT 与实际一致",
    ecoPort === target.port, `pm2=${ecoPort} 实际=${target.port}`);

  const firewallSrc = read("check-firewall.js");
  check("check-firewall.js 默认端口与实际一致",
    new RegExp(`\\|\\|\\s*${target.port}\\b`).test(firewallSrc),
    `期望兜底 ${target.port}`);

  /* nginx 模板也要对齐 —— 它恰恰是**最容易漏**的一处：
     .env / pm2 / 防火墙脚本都改了，唯独模板里还留着旧端口。
     部署完就是 502，而应用本身好好的，排查方向很容易跑偏。
     （这条以前没有，于是 nginx.conf.example 里的 3000 一直没人发现，
       直到有人照着模板部署才暴露。） */
  const nginxSrc = read("nginx.conf.example");
  const nginxPorts = [...nginxSrc.matchAll(/proxy_pass\s+http:\/\/127\.0\.0\.1:(\d+)/g)].map((m) => m[1]);
  check("nginx.conf.example 有反代目标", nginxPorts.length > 0, `${nginxPorts.length} 处`);
  check("nginx.conf.example 的反代端口与实际一致",
    nginxPorts.length > 0 && nginxPorts.every((p) => p === String(target.port)),
    nginxPorts.length === 0
      ? "没找到 proxy_pass"
      : (nginxPorts.every((p) => p === String(target.port))
        ? `均为 ${target.port}`
        : `实际是 ${[...new Set(nginxPorts)].join(", ")}，应为 ${target.port}`));

  /* deploy.sh 同样要对齐，而且它的错法特别阴：
     它一边往 .env 写 PORT，一边用**同一个端口**做健康检查。
     写错的话 —— pm2 注入的 PORT 优先级高于 .env，会盖掉 .env 里的值 ——
     应用实际监听的端口和脚本探测的端口不一致，脚本就报「健康检查失败」，
     而服务本身好好的。排查方向会完全跑偏到「服务没起来」上。 */
  const deploySrc = read("deploy.sh");
  const deployPort = (deploySrc.match(/^PORT=(\d+)/m) || [])[1];
  check("deploy.sh 写进 .env 的 PORT 与实际一致",
    deployPort === String(target.port),
    `脚本里是 ${deployPort}，实际 ${target.port}`);
  check("deploy.sh 的健康检查探的是同一个端口",
    new RegExp(`127\\.0\\.0\\.1:${target.port}/healthz`).test(deploySrc),
    `期望探 ${target.port}`);

  /* config.js 的**兜底值**也要是同一个端口。
     它以前是 3000：忘了 `cp .env.example .env` 时应用会静默监听 3000，
     而 nginx 反代的是 3101，于是 502 —— 现象和「服务没起来」一模一样。
     兜底值没有任何理由跟别处不一样。 */
  const configSrc = stripComments(read("src/config.js"));
  const configFallback = (configSrc.match(/num\(process\.env\.PORT,\s*(\d+)\)/) || [])[1];
  check("config.js 的 PORT 兜底值与项目一致",
    configFallback === String(target.port),
    `兜底是 ${configFallback}，应为 ${target.port}`);

  /* ── 6b. README 里的套件数 ──
     这个数改一次就容易错一次（加 test:fresh 时就写错过），而错的地方
     恰恰是别人读 README 判断规模时最依赖的数字。让它自己核对：
     test:all 里到底串了几个套件，README 就得写几。 */
  console.log("\n6b. README 与 test:all 的套件数一致");
  const scripts = JSON.parse(read("package.json")).scripts || {};
  /* test:all 现在是一层包装（run-all.js，跑完顺便核对 README 的项数），
     真正的链在 test:all:chain 里。这里要读**链**，不是包装。
     留个兜底：万一有人把包装去掉、链改回 test:all，也别因此报错。 */
  const chainScript = scripts["test:all:chain"] || scripts["test:all"] || "";
  const chained = chainScript.split("&&").length;
  const readmeSrc = read("README.md");
  /* 括号可能是全角也可能是半角，别只认一种 —— 第一版只认全角，
     README 里换了个括号就报「没找到」，而数其实写对了。 */
  const claimed = (readmeSrc.match(/一次跑完所有套件[（(]\s*\d+\s*项\s*\/\s*(\d+)\s*个套件[）)]/) || [])[1];
  check("README 写了套件数", !!claimed, claimed ? `${claimed} 个` : "没找到「N 个套件」");
  check(`README 的套件数(${claimed}) 与 test:all 实际(${chained}) 一致`,
    String(chained) === String(claimed), `实际 ${chained}`);

  /* 反过来也要守：新增了套件却没串进 test:all，它永远跑不到。
     但有两个**故意不串**的：defects 要跑 8 分钟且只是个自检，coverage 是
     找缺口的工具而非门禁。所以维护一张豁免表，而不是放水成「最多允许一个」。 */
  const NOT_IN_ALL = new Set([
    "verify-test-infra.js",           // 它就是 test:all 的第一棒，自己串自己没意义
    "verify-event-ui-defects.js",     // 跑 8 分钟，且只是 eventui 的反向自检
    "verify-event-ui-coverage.js",    // 找缺口的工具，不是门禁
  ]);
  const allSuiteFiles = fs
    .readdirSync(__dirname)
    .filter((f) => /^verify-.*\.js$/.test(f))
    .filter((f) => !NOT_IN_ALL.has(f));
  const orphan = allSuiteFiles.filter((f) => !chainScript.includes(f));
  check("每个 verify-*.js 都串进了 test:all（豁免的另列）", orphan.length === 0,
    orphan.length ? `未串入: ${orphan.join(", ")}` : `豁免 ${NOT_IN_ALL.size} 个`);

  /* 再反过来：test:all 里每个套件都该在 README 的表格里有自己一行。
     加了套件却忘了写文档，读者就不知道它存在、更不知道它有多少项。
     （项数本身这里核不了 —— 要知道别的套件有几项就得把它们都跑一遍，
       而本套件正是 test:all 的第一棒。至少先把「有没有这一行」守住。） */
  const chainedCmds = chainScript.split("&&").map((s) => s.trim());
  const nameByCmd = {};
  for (const [name, cmd] of Object.entries(scripts)) if (name !== "test:all") nameByCmd[cmd] = name;
  const missingRows = [];
  for (const cmd of chainedCmds) {
    const name = nameByCmd[cmd];
    if (!name) continue;
    const label = name === "test" ? "npm test" : `npm run ${name}`;
    if (!readmeSrc.includes(`\`${label}\``)) missingRows.push(label);
  }
  check("test:all 里每个套件都在 README 表格里有对应行", missingRows.length === 0,
    missingRows.length ? `缺: ${missingRows.join(", ")}` : `${chainedCmds.length} 个都有`);

  /* ── 7. 数据库保持干净 ── */
  console.log("\n7. 数据库无测试残留");
  try {
    const Database = require("better-sqlite3");
    const CONFIG = require("./src/config");
    const fs = require("fs");
    /* ⚠️ 数据库分区之后 DB_PATH 是 data/db/app.db，它（连同 data/db/）是
       **应用启动时**才创建的。在还没跑过服务的环境里直接 open 会抛
       "unable to open database file" —— readonly 模式不会替你建库。
       库文件不存在 = 当然也不可能有测试残留，直接算通过。
       （不能 mkdir 了事：目录建出来、文件还是没有，照样打不开。） */
    if (!fs.existsSync(CONFIG.DB_PATH)) {
      check("当前库里没有测试账号", true, "库文件还不存在（这个环境没跑过服务），无残留可言");
    } else {
      const db = new Database(CONFIG.DB_PATH, { readonly: true });
      const names = db.prepare("SELECT username FROM users").all().map((u) => u.username);
      db.close();
      const dirty = names.filter((n) =>
        /^t_[ab]_/.test(n) || /^calltest_/.test(n) || /^limit_probe/.test(n) ||
        /^wsdbg_/.test(n) || /^probe_/.test(n) || /^smoke_/.test(n)
      );
      check("当前库里没有测试账号", dirty.length === 0,
        dirty.length ? `残留: ${dirty.join(", ")}` : `共 ${names.length} 个账号`);
    }
  } catch (e) {
    check("读取数据库", false, e.message);
  }

  console.log(`\n═══ 自检完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error("自检异常:", e.message);
  process.exit(1);
});

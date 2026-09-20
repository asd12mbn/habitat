/**
 * 栖息地 · 中转服务端到端测试
 *
 * 用法：
 *   node test-relay.js                        # 默认 http://localhost:3000
 *   BASE=http://localhost:3010 node test-relay.js
 *
 * 覆盖：注册/登录/资料/鉴权 · 密文中继 · presence · typing ·
 *      密钥交换 · 离线补投 · 通话信令（含「发消息后立即拨号」回归）· 限流边界
 */

const WebSocket = require("ws");
const { resolveTarget } = require("./lib-resolve-target");

/*
 * BASE 的解析交给 lib-resolve-target 统一处理：
 *   优先环境变量 BASE，其次自动探测本机正在监听的 3xxx 端口，
 *   并且必须能通过 /healthz 探针，避免误连 3000 端口上的无关站点。
 * 之前这里写死 localhost:3000，服务一换端口就会对着别的网站做断言，
 * 报出一堆假失败。真正的 BASE 在下面异步解析后赋值。
 */
let BASE = "";
let WS_BASE = "";
// 与服务端 MAX_MESSAGE_BYTES 默认值保持一致（仅用于构造超限测试数据）
const CONFIG_LIMIT = Number.parseInt(process.env.MAX_MESSAGE_BYTES, 10) || 256 * 1024;

let passed = 0;
let failed = 0;

function check(label, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`   ✓ ${label}${detail ? `  ${detail}` : ""}`);
  } else {
    failed += 1;
    console.log(`   ✗ ${label}${detail ? `  ${detail}` : ""}`);
  }
}

async function api(path, body, token) {
  const res = await fetch(`${BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 登录，不存在则注册后再登录 */
async function ensureAccount(username, password, displayName) {
  const login = await api("/api/auth/login", { username, password });
  if (login.data.token) return login.data;

  const reg = await api("/api/auth/register", { username, password, displayName });
  if (!reg.data.user) throw new Error(`账号 ${username} 注册失败: ${JSON.stringify(reg.data)}`);

  const retry = await api("/api/auth/login", { username, password });
  if (!retry.data.token) throw new Error(`账号 ${username} 登录失败`);
  return retry.data;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/relay?token=${encodeURIComponent(token)}`);
    const state = { ws, inbox: [] };
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`连接超时（${WS_BASE}/relay，已收到 ${state.inbox.length} 条消息）`));
    }, 8000);

    ws.on("message", (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      state.inbox.push(msg);
      if (msg.type === "hello" && !settled) {
        settled = true;
        clearTimeout(timer);
        state.hello = msg;
        resolve(state);
      }
    });

    ws.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    ws.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`连接被关闭，code=${code}`));
    });
  });
}

const send = (state, data) => state.ws.send(JSON.stringify(data));
const of = (state, type) => state.inbox.filter((m) => m.type === type);

(async () => {
  const stamp = Date.now().toString(36).slice(-6);

  // 先解析目标地址，再打印横幅（否则横幅里会是空的）
  const target = await resolveTarget();
  BASE = target.base;
  WS_BASE = BASE.replace(/^http/, "ws");
  console.log(`\n═══ 栖息地 · 中转服务端到端测试 ═══\n目标: ${BASE}  (来源: ${target.source})\n`);

  /* ── 1. 健康检查 ── */
  console.log("1. 健康检查");
  const health = await api("/api/health");
  check("健康检查返回 ok", health.data.status === "ok");
  check("存活探针 /healthz", (await fetch(`${BASE}/healthz`)).status === 200);

  /* 开跑前先重置限流配额。
     本测试每轮会故意发 2 次错误密码来验证 401 分支，
     连跑十几轮就会耗尽 40 次配额，之后只能干等 10 分钟。
     这个端点仅开发环境存在，生产环境返回 404，
     所以拿不到就静默跳过 —— 生产环境下本来也不该跑这个测试。 */
  try {
    const reset = await fetch(`${BASE}/api/testing/reset-limits`, { method: "POST" });
    if (reset.ok) console.log("   （已重置限流配额）");
  } catch { /* 端点不存在就算了，下面撞上限流有兜底提示 */ }

  /* ── 2. 注册与登录 ── */
  console.log("\n2. 注册 / 登录 / 鉴权");
  const userA = `t_a_${stamp}`;
  const userB = `t_b_${stamp}`;
  const password = "secret123";

  const regA = await api("/api/auth/register", { username: userA, password, displayName: "测试甲" });
  /* 连续跑测试会撞上登录接口的防风控限流（10 分钟 40 次）。
     这是生产环境的正确行为，不是缺陷——此时应提示换端口而非报一堆假失败。 */
  if (regA.status === 429) {
    console.log("\n⚠ 登录接口触发限流（429）。这是预期的防爆破行为。");
    console.log("  请等待约 10 分钟，或换一个端口重启服务端后重跑：");
    console.log("    PORT=3102 node server.js              # 换端口（原 3101 被占用时）"); // port-check: fixture (提示文案)
    console.log("    BASE=http://localhost:3102 node test-relay.js"); // port-check: fixture (提示文案)
    console.log("  （启用 TLS 时把 http 换成 https）\n");
    process.exit(2);
  }
  check("注册新用户返回 201", regA.status === 201 && !!regA.data.user);
  check("注册响应带 wsUrl（动态推导，非硬编码）", typeof regA.data.wsUrl === "string" && regA.data.wsUrl.endsWith("/relay"), regA.data.wsUrl);
  check("注册响应带 iceServers", Array.isArray(regA.data.iceServers));

  /* 注册即签发令牌，前端无需再登录一次。
     同时用该令牌直接调受保护接口，确认它真的可用而非只是个字段。 */
  check("注册响应直接带 token（省掉一次登录往返）", typeof regA.data.token === "string" && regA.data.token.length > 10);
  if (regA.data.token) {
    const meViaRegToken = await api("/api/me", null, regA.data.token);
    check("注册下发的 token 可直接访问受保护接口", meViaRegToken.status === 200 && meViaRegToken.data.user?.username === userA);
  }

  const dup = await api("/api/auth/register", { username: userA, password, displayName: "重复" });
  check("重复用户名被拒（409）", dup.status === 409);

  const weak = await api("/api/auth/register", { username: `t_w_${stamp}`, password: "123" });
  check("弱密码被拒（400）", weak.status === 400);

  check("非法用户名被拒（400）", (await api("/api/auth/register", { username: "a b!", password })).status === 400);

  const loginA = await api("/api/auth/login", { username: userA, password });
  check("已有账号登录成功", !!loginA.data.token);

  // 第二个账号：注册后登录（后续用于双端互发消息与通话）
  await api("/api/auth/register", { username: userB, password, displayName: "测试乙" });
  const loginB = await api("/api/auth/login", { username: userB, password });
  check("第二账号登录成功", !!loginB.data.token);

  const badLogin = await api("/api/auth/login", { username: userA, password: "wrong-password" });
  check("错误密码被拒（401）", badLogin.status === 401);

  const noAuth = await api("/api/users");
  check("未带 token 访问受保护接口被拒（401）", noAuth.status === 401);

  const tokenA = loginA.data.token;
  const tokenB = loginB.data.token;

  /* ── 3. 资料接口 ── */
  console.log("\n3. 用户资料");
  const me = await api("/api/me", null, tokenA);
  check("获取当前用户", me.data.user?.username === userA);

  const patched = await fetch(`${BASE}/api/me`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ displayName: "测试甲改", bio: "你好", avatarColor: "avatar-mint" }),
  });
  const patchedData = await patched.json();
  check("更新资料成功", patchedData.user?.displayName === "测试甲改" && patchedData.user?.bio === "你好");

  /* 修改密码：错误原密码必须被拒，正确原密码才能改，且改后旧密码立即失效 */
  const wrongOld = await api("/api/me/password", { oldPassword: "definitely-wrong", newPassword: "newpass123" }, tokenA);
  check("原密码错误时拒绝修改", wrongOld.status === 400);

  const tooShort = await api("/api/me/password", { oldPassword: password, newPassword: "123" }, tokenA);
  check("新密码过短被拒（400）", tooShort.status === 400);

  const changed = await api("/api/me/password", { oldPassword: password, newPassword: "newpass123" }, tokenA);
  check("原密码正确时修改成功", changed.status === 200 && changed.data.ok === true);

  const oldPwdLogin = await api("/api/auth/login", { username: userA, password: password });
  check("改密后旧密码无法登录（401）", oldPwdLogin.status === 401);

  const newPwdLogin = await api("/api/auth/login", { username: userA, password: "newpass123" });
  check("改密后新密码可登录", newPwdLogin.status === 200 && !!newPwdLogin.data.token);

  /* 改密会使旧 token 失效（服务端按会话吊销），后续环节统一改用新 token */
  const tokenA2 = newPwdLogin.data.token || tokenA;

  /* 头像上传：前端压到 128px/JPEG 后以 base64 传输，base64 会膨胀约 33%。
     服务端 MAX_JSON_BYTES 若仍是 64kb，正常头像会被 413 挡掉。 */
  const avatarOk = await api(
    "/api/me/avatar",
    { avatar: "data:image/jpeg;base64," + "A".repeat(120_000) },
    tokenA2
  );
  check("约 160KB 的头像可上传（JSON 体积上限已放宽）", avatarOk.status === 200 && !!avatarOk.data.user, `status=${avatarOk.status}`);

  const avatarBadType = await api("/api/me/avatar", { avatar: "data:text/html;base64,PHNjcmlwdD4=" }, tokenA2);
  check("非图片类型的 data URI 被拒（防 XSS）", avatarBadType.status === 400);

  const avatarTooBig = await api(
    "/api/me/avatar",
    { avatar: "data:image/jpeg;base64," + "A".repeat(500_000) },
    tokenA2
  );
  check("超大头像被拒（413）", avatarTooBig.status === 413);

  /* ── 4. WebSocket 连接与握手 ── */
  console.log("\n4. WebSocket 握手");
  const connA = await connect(tokenA2);
  const connB = await connect(tokenB);
  check("双方连接建立并收到 hello", !!connA.hello && !!connB.hello);
  check("hello 携带在线用户列表", Array.isArray(connA.hello.onlineUsers));
  check("hello 下发 iceServers（供前端建通话）", Array.isArray(connA.hello.iceServers), JSON.stringify(connA.hello.iceServers));

  await sleep(300);
  const presenceSeen = connA.inbox.some((m) => m.type === "presence" && m.userId === loginB.data.user.id && m.online);
  check("presence 广播对方上线", presenceSeen);

  /* ── 4b. ICE 服务器组装（TURN 配错是最难查的一类故障）──
     只填 TURN_URLS、忘了凭据 → 下发一个**无法认证**的 TURN，
     浏览器尝试后静默回退，界面上完全看不出来，症状和「没配 TURN」一样。
     用子进程跑各种配置组合，验证组装结果和启动告警。 */
  console.log("\n4b. ICE 服务器组装");
  const { execFileSync } = require("child_process");
  const buildIce = (env) => {
    const out = execFileSync(
      process.execPath,
      ["-e", "process.stdout.write(JSON.stringify(require('./src/config').ICE_SERVERS))"],
      { cwd: __dirname, encoding: "utf8", env: { ...process.env, ...env } },
    );
    /* ⚠️ stdout 里**不只有** JSON：src/config.js 在「TURN 配齐」等情况下会
       console.log 一行诊断（如「[config] ICE：STUN + TURN 已下发」）。
       原实现直接 JSON.parse(out)，那行日志一出现就抛
       「Unexpected token 'c'」把整条测试链打断 —— 而它恰恰在**测 TURN**，
       等于 TURN 功能一旦可用，这节必崩。
       改成从输出里挑出 JSON 行（最后一行以 [ 或 { 开头的），不依赖别的日志。 */
    const jsonLine = out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^[[{]/.test(s)).pop();
    if (!jsonLine) throw new Error(`ICE_SERVERS 子进程没有输出 JSON：${JSON.stringify(out.slice(0, 200))}`);
    return JSON.parse(jsonLine);
  };
  const stunOnly = buildIce({ TURN_URLS: "", TURN_USERNAME: "", TURN_CREDENTIAL: "" });
  check("只有 STUN 时下发 STUN（不是空数组）",
    stunOnly.length === 1 && stunOnly[0].urls.some((u) => u.startsWith("stun:")),
    JSON.stringify(stunOnly));

  /* 3478 是 TURN 标准端口，不是本服务的监听端口 —— 标注豁免，
     免得被「未写死端口」那条检查误判（它的判据是「像主机名的:数字」，
     t.example.com:3478 正好长得一样）。规则本身是对的，不该放宽。 */
  const TURN_FIXTURE = "turn:t.example.com:3478"; // port-check: fixture
  const withTurn = buildIce({
    TURN_URLS: `${TURN_FIXTURE}?transport=udp,${TURN_FIXTURE}?transport=tcp`,
    TURN_USERNAME: "u", TURN_CREDENTIAL: "p",
  });
  const turnEntry = withTurn.find((s) => s.urls.some((u) => u.startsWith("turn:")));
  check("配齐 TURN 后下发给前端", !!turnEntry, JSON.stringify(withTurn));
  check("TURN 条目带凭据", turnEntry?.username === "u" && turnEntry?.credential === "p",
    `username=${turnEntry?.username} credential=${turnEntry?.credential ? "有" : "无"}`);
  check("STUN 与 TURN 分成两条（一条里混协议，浏览器可能不认）",
    withTurn.length === 2, `实际 ${withTurn.length} 条`);

  /* 下面这两条守的是「配错了要说出来」。写错配置却毫无提示，
     是本项目反复出现的那类故障。 */
  /* 告警走的是 console.warn 即 **stderr**，而 execFileSync 默认只返回 stdout。
     第一版就这么漏掉了（断言报「没有告警」，其实告警好好地在那儿）——
     测试自己写错方向，比没有测试更误导人。 */
  const warnOf = (env) => {
    const { spawnSync } = require("child_process");
    const r = spawnSync(process.execPath, ["-e", "require('./src/config')"], {
      cwd: __dirname, encoding: "utf8", env: { ...process.env, ...env },
    });
    return String(r.stdout || "") + String(r.stderr || "");
  };
  const noCred = warnOf({ TURN_URLS: TURN_FIXTURE, TURN_USERNAME: "", TURN_CREDENTIAL: "" });
  check("配了 TURN_URLS 但没凭据 → 启动时告警（否则静默失败，极难查）",
    /TURN 配置看起来不完整/.test(noCred) && /TURN_USERNAME|TURN_CREDENTIAL/.test(noCred),
    noCred.trim().split("\n")[1]?.trim().slice(0, 50) || "没有告警");

  const noUrl = warnOf({ TURN_URLS: "", TURN_USERNAME: "u", TURN_CREDENTIAL: "p" });
  check("配了凭据但没 TURN_URLS → 启动时告警（否则凭据被静默忽略）",
    /TURN 配置看起来不完整/.test(noUrl), noUrl.trim().split("\n")[1]?.trim().slice(0, 50) || "没有告警");

  const okEnv = warnOf({
    TURN_URLS: TURN_FIXTURE, TURN_USERNAME: "u", TURN_CREDENTIAL: "p",
  });
  check("配置完整时不告警（否则就是误报，没人会看）",
    !/TURN 配置看起来不完整/.test(okEnv), okEnv.trim().slice(0, 60) || "无告警");

  /* ── 5. 密文消息中继 ── */
  console.log("\n5. 密文消息中继");
  const cipher = { ct: "kJ8f3k2jF9", iv: "AAAABBBBCCCC" };
  send(connB, { type: "message", to: loginA.data.user.id, payload: cipher });
  await sleep(400);

  const relayed = of(connA, "message").find((m) => m.from === loginB.data.user.id);
  check("消息成功中继到对方", !!relayed);
  check("密文 payload 原样透传（服务端不可读）", JSON.stringify(relayed?.payload) === JSON.stringify(cipher));
  check("发送方收到 ack", of(connB, "ack").length > 0);

  /* ── 6. 打字状态 ── */
  console.log("\n6. 打字状态");
  send(connB, { type: "typing", to: loginA.data.user.id });
  await sleep(300);
  check("typing 转发成功", of(connA, "typing").some((t) => t.from === loginB.data.user.id));

  /* ── 7. 密钥交换 ── */
  console.log("\n7. 密钥交换");
  send(connB, { type: "key-exchange", to: loginA.data.user.id, payload: { publicKey: "BASE64_PUB_KEY" } });
  await sleep(300);
  check("key-exchange 转发成功", of(connA, "key-exchange").some((k) => k.payload?.publicKey === "BASE64_PUB_KEY"));

  /* ── 8. 通话信令：核心回归 ── */
  console.log("\n8. 通话信令（WebRTC）");

  // 8.1 回归：发完消息立刻拨号，信令不得被限流丢弃
  const errsBefore = of(connB, "error").length;
  send(connB, { type: "message", to: loginA.data.user.id, payload: { ct: "x", iv: "y" } });
  send(connB, { type: "call-offer", to: loginA.data.user.id, payload: { sdp: "OFFER_SDP", video: true } });
  await sleep(500);
  check(
    "【回归】发消息后立即拨号，call-offer 未被限流丢弃",
    of(connA, "call-offer").some((c) => c.from === loginB.data.user.id),
  );
  check("【回归】该场景无 RATE_LIMITED 报错", of(connB, "error").length === errsBefore);

  // 8.2 完整握手：answer + ICE + end
  send(connA, { type: "call-answer", to: loginB.data.user.id, payload: { sdp: "ANSWER_SDP" } });
  for (let i = 0; i < 6; i += 1) {
    send(connA, { type: "call-ice", to: loginB.data.user.id, payload: { candidate: { candidate: `cand-${i}` } } });
  }
  await sleep(500);
  check("call-answer 转发到主叫方", of(connB, "call-answer").some((c) => c.payload?.sdp === "ANSWER_SDP"));
  check("ICE 候选全部转发（6 条）", of(connB, "call-ice").length === 6, `实际 ${of(connB, "call-ice").length} 条`);

  // 8.3 信令突发不误伤
  const burstBefore = of(connB, "error").length;
  for (let i = 0; i < 30; i += 1) {
    send(connB, { type: "call-ice", to: loginA.data.user.id, payload: { candidate: { candidate: `burst-${i}` } } });
  }
  await sleep(500);
  check("30 条信令连发不触发限流（网络抖动重传）", of(connB, "error").length === burstBefore);

  // 8.4 挂断
  send(connB, { type: "call-end", to: loginA.data.user.id, payload: { reason: "hangup" } });
  await sleep(300);
  check("call-end 转发成功", of(connA, "call-end").some((c) => c.payload?.reason === "hangup"));

  /* ── 9. ping / pong 心跳 ── */
  console.log("\n9. 心跳");
  send(connA, { type: "ping" });
  await sleep(300);
  check("ping 返回 pong", of(connA, "pong").length > 0);

  /* ── 10. 离线补投 ── */
  console.log("\n10. 离线消息补投");
  connB.ws.close();
  await sleep(400);
  send(connA, { type: "message", to: loginB.data.user.id, payload: { ct: "OFFLINE_CT", iv: "OFFLINE_IV" } });
  await sleep(400);

  const connB2 = await connect(tokenB);
  await sleep(500);
  const offlineMsg = of(connB2, "message").find((m) => m.payload?.ct === "OFFLINE_CT");
  check("离线期间的密文消息在重连后补投", !!offlineMsg);
  check("补投后发送 offline-delivered 通知", of(connB2, "offline-delivered").length > 0);

  /* ── 11. 边界与安全 ── */
  console.log("\n11. 边界与安全");

  const badTokenCode = await new Promise((resolve) => {
    const ws = new WebSocket(`${WS_BASE}/relay?token=bad-token-value`);
    ws.on("close", (code) => resolve(code));
    ws.on("error", () => resolve(-1));
    setTimeout(() => resolve(-2), 4000);
  });
  check("无效 token 被拒绝（4001）", badTokenCode === 4001, `code=${badTokenCode}`);

  // 非法 JSON 与未知类型都只在协议层被拒，不影响连接存活
  connA.ws.send("这不是 JSON{{{");
  await sleep(400);
  check("非法 JSON 被拒（BAD_JSON）", of(connA, "error").some((e) => e.code === "BAD_JSON"));

  const unknownErrBefore = of(connA, "error").length;
  send(connA, { type: "totally-unknown-type", to: loginB.data.user.id });
  await sleep(400);
  check("未知消息类型被拒（UNKNOWN_TYPE）", of(connA, "error").slice(unknownErrBefore).some((e) => e.code === "UNKNOWN_TYPE"));

  // 超大消息放在最后：即使连接被重置也不影响前面的断言。
  // 体量取「业务上限 + 32KB」——足以触发业务层 TOO_LARGE，又低于协议层 maxPayload(2×上限)，
  // 从而验证「被友好拒绝且连接保持可用」，而非被协议层直接掐断。
  const oversized = "x".repeat(CONFIG_LIMIT + 32 * 1024);
  const errsBeforeSize = of(connA, "error").length;
  send(connA, { type: "message", to: loginB.data.user.id, payload: oversized });
  await sleep(600);
  const connAlive = connA.ws.readyState === 1;
  check(
    "超大消息被拒且连接保持可用（TOO_LARGE）",
    connAlive && of(connA, "error").slice(errsBeforeSize).some((e) => e.code === "TOO_LARGE"),
    connAlive ? "" : "连接被中断",
  );

  /* ── 12. 登出吊销 ── */
  console.log("\n12. 会话吊销");
  const logout = await api("/api/auth/logout", {}, tokenA2);
  check("登出成功", logout.data.ok === true);
  check("登出后 token 失效", (await api("/api/me", null, tokenA2)).status === 401);

  /* ── 收尾 ── */
  try { connA.ws.close(); } catch { /* ignore */ }
  try { connB2.ws.close(); } catch { /* ignore */ }
  try { connB.ws.close(); } catch { /* ignore */ }

  /* 自清理：测试账号不能留在正式库里。
     否则每跑一次测试就多两个「测试甲/测试乙」，
     用户登录后好友列表里会堆满这些无意义条目。
     只在本地直连且能读到库文件时才清（服务部署在远端时删不到）。 */
  cleanupTestUsers(userA, userB);

  console.log(`\n═══ 测试完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.error("\n测试异常终止:", err.message);
  process.exit(1);
});

/**
 * 删除本次测试创建的两个账号。
 * 仅在「本机能打开这个数据库文件」时才执行 —— 这比判断 BASE 是不是
 * localhost 更可靠：测试完全可以用局域网 IP 连本机服务（我们就是这么做的），
 * 那时 BASE 是 10.x.x.x，用 hostname 判断会误判成「远端」而跳过清理，
 * 结果每跑一次测试就攒两个脏账号。
 * 任何失败都静默忽略 —— 清理是尽力而为，不该影响测试结论。
 */
function cleanupTestUsers(...usernames) {
  try {
    const Database = require("better-sqlite3");
    const CONFIG = require("./src/config");
    const fs = require("fs");
    /* 服务在远端时本地没有这个库文件，直接跳过，避免误删本地同名库 */
    if (!CONFIG.DB_PATH || !fs.existsSync(CONFIG.DB_PATH)) return;

    const db = new Database(CONFIG.DB_PATH);
    const del = db.prepare("DELETE FROM users WHERE username = ?");
    let n = 0;
    for (const u of usernames) n += del.run(u).changes;
    db.close();
    if (n) console.log(`   （已清理 ${n} 个测试账号，避免污染好友列表）`);
  } catch { /* 清理失败不影响测试结果 */ }
}

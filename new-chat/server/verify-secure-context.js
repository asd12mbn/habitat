/**
 * 安全上下文与 HTTPS 验证。
 *
 * 针对浏览器控制台报出的两类问题：
 *
 * 1) `Cannot read properties of undefined (reading 'generateKey')`
 *    —— crypto.subtle 只在**安全上下文**（https / localhost）下存在。
 *    用 http://<局域网IP> 访问时它是 undefined，而端到端加密完全依赖它。
 *    症状极具迷惑性：页面正常、好友显示在线、消息也渲染成「已加密」，
 *    但对方永远收不到 —— 因为加密这一步根本没跑起来。
 *
 * 2) COOP / Origin-Agent-Cluster 警告
 *    —— 非可信源下这些头会被浏览器忽略并刷警告。
 *
 * 用法：node verify-secure-context.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

let pass = 0, fail = 0;
const check = (n, ok, d) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${n}${d ? "  " + d : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${n}${d ? "  " + d : ""}`); fail++; }
};

const root = __dirname;
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const appSrc = read("public/app.js");
const serverSrc = read("server.js");
const configSrc = read("src/config.js");

(async () => {
  console.log("\n═══ 安全上下文与 HTTPS 验证 ═══\n");

  /* ══ 一、服务端必须支持 HTTPS ══ */
  console.log("1. 服务端 HTTPS 支持");

  check("server.js 引入了 https 模块", /require\(\s*["']https["']\s*\)/.test(serverSrc), "");
  check("config.js 暴露 TLS_ENABLED 开关", /TLS_ENABLED/.test(configSrc), "");
  /* 断言的是「两个分支都存在且各自用了正确的模块」，
     不是「它们紧挨着」—— 中间隔着 try/catch 读证书的逻辑，
     用窗口长度做断言会因为无关代码增删而假失败。 */
  check("TLS_ENABLED 为真时用 https.createServer",
    /if\s*\(\s*CONFIG\.TLS_ENABLED\s*\)[\s\S]*?https\.createServer/.test(serverSrc), "");
  check("TLS_ENABLED 为假时退回 http.createServer",
    /\}\s*else\s*\{[\s\S]*?http\.createServer/.test(serverSrc), "");

  /* 证书只配一半是典型的手误，必须直接报错而不是静默降级成 http ——
     静默降级会让加密在局域网下失效，而症状要很久后才暴露。 */
  check("证书与私钥只配一个时明确报错（不静默降级）",
    /TLS_CERT\s*&&\s*!CONFIG\.TLS_KEY[\s\S]{0,200}process\.exit\(1\)/.test(configSrc.replace(/CONFIG\./g, ""))
    || /\(CONFIG\.TLS_CERT\s*&&\s*!CONFIG\.TLS_KEY\)/.test(configSrc),
    "");

  /* 启动日志必须提醒 http 下加密不可用 —— 这是最容易被忽略的坑 */
  check("未启用 TLS 时启动日志会提示加密不可用",
    /未启用[\s\S]{0,200}(局域网|加密)/.test(serverSrc), "");

  /* ══ 一之二、同端口 HTTP → HTTPS 自动跳转 ══
     真实故障：用户输 http://<IP>:<端口>，而服务只监听 https，
     明文握手直接断连，浏览器只给一句「无法访问此网站」，
     完全看不出是协议写错了。
     注意：**另开一个端口做跳转解决不了这个问题** ——
     写错的是这个端口上的协议，不是端口本身。 */
  console.log("\n1b. 同端口 HTTP → HTTPS 自动跳转");

  check("引入了 net 模块（做 TLS/明文分流需要裸 socket）",
    /require\(\s*["']net["']\s*\)/.test(serverSrc), "");
  check("存在协议分流函数", /function createProtocolMultiplexer\s*\(/.test(serverSrc), "");
  check("用 TCP 首字节 0x16 判定 TLS 握手",
    /chunk\[0\]\s*===\s*0x16/.test(serverSrc), "");
  /* 偷看的那个字节必须放回流里，否则 TLS 握手会少一个字节，
     症状是 https 也连不上 —— 比不加分流还糟。 */
  check("偷看的字节会被 unshift 放回流中",
    /socket\.unshift\(\s*chunk\s*\)/.test(serverSrc), "");
  check("分流前 pause、分流后 resume（避免首字节竞态）",
    /socket\.pause\(\)/.test(serverSrc) && /socket\.resume\(\)/.test(serverSrc), "");
  check("按判定结果把连接交给对应的服务器",
    /emit\(\s*["']connection["']\s*,\s*socket\s*\)/.test(serverSrc), "");
  check("分流器是实际监听的对象",
    /server\s*=\s*createProtocolMultiplexer\(/.test(serverSrc), "");
  /* upgrade 必须挂在 httpsServer 上：挂在分流器上收不到 upgrade 事件，
     wss 握手会全部失败，症状是「页面能开但永远未连接」。 */
  check("WebSocket 挂在 HTTPS 服务器而非分流器上",
    /createRelayServer\(\s*protocolTarget\s*\)/.test(serverSrc), "");
  check("明文分支只做跳转、不跑应用（不能把应用暴露在明文下）",
    /http\.createServer\(\s*toHttpsRedirect\s*\)/.test(serverSrc), "");
  /* 302 而不是 301：301 被浏览器永久缓存，换端口 / 换证书后一路跳去旧地址 */
  check("跳转用 302 而非 301（301 会被永久缓存）",
    /writeHead\(\s*302/.test(serverSrc) && !/writeHead\(\s*301/.test(serverSrc), "");
  check("跳转响应带 no-store", /["']no-store["']/.test(serverSrc), "");
  check("跳转保留原始路径与查询串", /\$\{req\.url/.test(serverSrc), "");
  check("跳转到同域名同端口的 https", /https:\/\/\$\{host\}/.test(serverSrc), "");
  check("启动日志说明明文会自动跳转", /明文访问自动 302 到 https/.test(serverSrc), "");

  /* ══ 二、证书生成能力 ══ */
  console.log("\n2. 自签证书生成");

  const genCertSrc = fs.existsSync(path.join(root, "gen-cert.js")) ? read("gen-cert.js") : "";
  check("存在 gen-cert.js", genCertSrc.length > 0, "");
  check("证书 SAN 包含 IP 条目（现代浏览器只看 SAN，不看 CN）",
    /subjectAltName/.test(genCertSrc) && /IP:\$\{ip\}/.test(genCertSrc), "");
  check("证书 SAN 包含 localhost", /DNS:localhost/.test(genCertSrc), "");
  check("有效期 ≤825 天（浏览器认可上限）",
    /-days["'],\s*["'](\d+)/.test(genCertSrc) && Number((genCertSrc.match(/-days["'],\s*["'](\d+)/) || [])[1]) <= 825,
    (genCertSrc.match(/-days["'],\s*["'](\d+)/) || [])[1] + " 天");

  /* 实际产物校验 */
  const certPath = path.join(root, "certs", "cert.pem");
  const keyPath = path.join(root, "certs", "key.pem");
  check("证书文件已生成", fs.existsSync(certPath), certPath);
  check("私钥文件已生成", fs.existsSync(keyPath), keyPath);
  if (fs.existsSync(certPath)) {
    const { execFileSync } = require("child_process");
    let san = "";
    try {
      san = execFileSync("openssl", ["x509", "-in", certPath, "-noout", "-ext", "subjectAltName"],
        { encoding: "utf8" });
    } catch { /* openssl 不可用（Windows 开发机常见）→ 走下面的 Node 回退 */ }
    /* 没有 openssl 时用 node:crypto 读 —— 输出格式与 openssl 一致（IP Address:x.x.x.x）。
       为什么必须有这条回退：缺 openssl 时上面那句 catch 会把 san 留空，
       于是这条断言在 Windows 上**恒定失败** —— 而 test:all 是一条 && 链，
       第一处失败就把后面全部套件挡在外面（实测整条链只跑了 2 个套件就停）。
       回归网不能因为「开发机没装某个命令行工具」而出现整段盲区。 */
    if (!san) {
      try {
        const { X509Certificate } = require("crypto");
        san = new X509Certificate(fs.readFileSync(certPath)).subjectAltName || "";
      } catch { /* 证书本身坏了 —— 下面的断言会如实报出来 */ }
    }
    check("证书 SAN 解析成功且含 IP 地址",
      /IP Address:\s*\d+\.\d+\.\d+\.\d+/.test(san),
      (san.match(/IP Address:\s*\S+/g) || []).join(" ") || "未解析到");
  }

  /* 私钥绝不能进版本库 —— 这是安全问题，不是风格问题 */
  const gitignore = fs.existsSync(path.join(root, ".gitignore")) ? read(".gitignore") : "";
  check(".gitignore 排除了证书私钥（不可提交）",
    /certs\//.test(gitignore) || /\.pem/.test(gitignore),
    gitignore.split("\n").filter((l) => /cert|pem|key/i.test(l)).join(" ") || "未找到相关规则");

  /* ══ 三、前端必须优雅处理「没有 WebCrypto」而不是抛 TypeError ══ */
  console.log("\n3. 前端在不安全上下文下的降级");

  check("存在 hasWebCrypto() 探测函数", /function hasWebCrypto\s*\(/.test(appSrc), "");
  check("存在 isInsecureContext() 判断函数", /function isInsecureContext\s*\(/.test(appSrc), "");
  check("ensureMyKeys 在缺少 subtle 时显式抛错（而非抛出 TypeError）",
    /if\s*\(\s*!hasWebCrypto\(\)\s*\)\s*throw new Error\(/.test(appSrc), "");
  check("错误信息提示改用 HTTPS（可操作）",
    /非 HTTPS|改用 https/.test(appSrc), "");
  check("sendMessage 发送前拦截不可加密的情况",
    /if\s*\(\s*!hasWebCrypto\(\)\s*\)\s*\{[\s\S]{0,200}showToast/.test(appSrc), "");
  check("catch 分支优先使用 error.message（保留可读原因）",
    /showToast\(\s*error\?\.\w*[Mm]essage/.test(appSrc), "");

  /* ══ 四、运行时：模拟不安全上下文，确认给出可读提示而非崩溃 ══ */
  console.log("\n4. 运行时：不安全上下文下的发送行为（jsdom）");

  const html = read("public/index.html");
  const relaySrc = read("public/relay-client.js");

  /**
   * 关键点：必须让页面的 location 是 http + 局域网 IP，
   * 并让 crypto.subtle 缺失 —— 复刻用户真实遇到的浏览器环境。
   */
  const runCase = async ({ hostname, protocol, withSubtle }) => {
    const virtualConsole = new VirtualConsole();
    const jsErrors = [];
    virtualConsole.on("jsdomError", (e) => jsErrors.push(e.message));

    const dom = new JSDOM(html, {
      url: `${protocol}//${hostname}:3101`, // port-check: fixture (jsdom 文档地址)
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole,
    });
    const { window } = dom;

    window.matchMedia = (q) => ({
      matches: false, media: String(q),
      addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {}, dispatchEvent: () => false,
    });
    window.crypto = window.crypto || {};
    window.crypto.getRandomValues = window.crypto.getRandomValues || ((arr) => {
      for (let i = 0; i < arr.length; i++) arr[i] = (i * 7 + 13) & 255; return arr;
    });
    /* 依据场景决定是否提供 subtle —— 这正是「安全上下文」有无的差别 */
    Object.defineProperty(window.crypto, "subtle", {
      value: withSubtle ? {
        async generateKey() { return { privateKey: {}, publicKey: {} }; },
        async exportKey() { return new Uint8Array([1, 2, 3, 4]).buffer; },
        async importKey() { return {}; }, async deriveKey() { return {}; },
        async encrypt(_a, _k, d) { return new Uint8Array(d).buffer; },
        async decrypt(_a, _k, d) { return new Uint8Array(d).buffer; },
      } : undefined,
      writable: true, configurable: true,
    });

    window.WebSocket = class {
      constructor(url) {
        this.url = url; this.readyState = 0; window.__ws = this;
        setTimeout(() => {
          this.readyState = 1; this.onopen?.({});
          this.onmessage?.({ data: JSON.stringify({
            type: "hello",
            user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" },
            onlineUsers: ["srv-bob"], iceServers: [],
          }) });
        }, 10);
      }
      send() {} close() { this.readyState = 3; }
      addEventListener() {} removeEventListener() {}
    };
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

    window.fetch = async (url) => {
      const u = String(url); let body = {};
      if (u.includes("/api/users")) body = { users: [
        { id: "srv-bob", username: "bob", displayName: "鲍勃", avatar: "鲍", bio: "", online: true },
      ], total: 1 };
      else if (u.includes("/api/me")) body = {
        user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" },
        wsUrl: `ws://${hostname}:3101/relay`, iceServers: [], // port-check: fixture
      };
      else if (u.includes("/api/ws-ticket")) body = { ticket: "t", expiresIn: 1000 };
      return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
    };

    window.localStorage.clear();
    window.localStorage.setItem("habitat_token", "fake-token");
    window.localStorage.setItem("habitat_user", JSON.stringify({
      id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱",
    }));

    const rs = window.document.createElement("script"); rs.textContent = relaySrc;
    window.document.head.appendChild(rs);
    const sc = window.document.createElement("script"); sc.textContent = appSrc;
    window.document.head.appendChild(sc);
    window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));

    await new Promise((r) => setTimeout(r, 450));

    const d = window.document;
    /* 选中好友并发送 —— 复刻用户的操作 */
    d.querySelector("[data-friend]")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));
    const input = d.getElementById("message-input");
    if (input) {
      input.value = "测试消息";
      d.getElementById("send-button")?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 350));
    }

    /* 收集界面上出现的提示文字 */
    const toastText = [...d.querySelectorAll(".toast, [id*=toast], .toast-wrap, .toast-stack")]
      .map((el) => el.textContent).join(" ");
    const bodyText = d.body.textContent || "";

    return { jsErrors, toastText, bodyText };
  };

  /* 场景 A：http + 局域网 IP + 无 subtle —— 用户的真实环境 */
  const insecure = await runCase({ hostname: "10.16.89.12", protocol: "http:", withSubtle: false });
  const allText = insecure.toastText + " " + insecure.bodyText;
  check("不安全上下文下发消息不抛未捕获的 TypeError",
    !insecure.jsErrors.some((e) => /generateKey|reading 'generateKey'/.test(e)),
    insecure.jsErrors.find((e) => /generateKey/.test(e)) || "");
  check("不安全上下文下给出「改用 HTTPS」的可操作提示",
    /HTTPS|https:\/\//.test(allText),
    (/HTTPS|https:\/\//.test(allText) ? "已提示" : "未提示，用户只会看到泛化的失败"));

  /* 场景 B：localhost（安全上下文）—— 应当正常走加密流程 */
  const secure = await runCase({ hostname: "localhost", protocol: "http:", withSubtle: true });
  check("localhost（安全上下文）下加密流程正常，不报「非 HTTPS」",
    !/非 HTTPS/.test(secure.toastText + secure.bodyText),
    "");

  console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e.message, "\n", e.stack);
  process.exit(1);
});

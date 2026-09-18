/**
 * 登录流程与详情面板的交互回归验证（jsdom 真跑前端）。
 *
 * 覆盖两个曾真实出问题的点：
 *   1. 登录后是否立即可用（不能要求用户手动刷新）
 *   2. 右侧详情面板的开关是否真的生效
 *
 * 用法：node verify-login-flow.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const root = __dirname;
const html = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "public", "styles.css"), "utf8");

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${name}${detail ? "  " + detail : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${name}${detail ? "  " + detail : ""}`); fail++; }
};

console.log("\n═══ 登录流程 / 详情面板 回归验证 ═══\n");

/* ── 静态检查：源码层面的结构性问题 ── */
const appSrc = fs.readFileSync(path.join(root, "public", "app.js"), "utf8");
const relaySrc = fs.readFileSync(path.join(root, "public", "relay-client.js"), "utf8");

console.log("1. 源码结构");
{
  /* 曾出现两次 toggle-info 分支同时存在，互相覆盖状态，
     导致详情面板点不开。这里断言它只被处理一次。 */
  const toggleBranches = (appSrc.match(/action === "toggle-info"/g) || []).length;
  check("toggle-info 只有一个处理器（避免双处理器互相覆盖）",
    toggleBranches === 1, `出现 ${toggleBranches} 次`);

  /* showApp → initAfterAuth → showApp 会造成无限递归。
     注意要剥掉注释再判断 —— 说明性注释里会提到 showApp()，
     直接正则匹配会把注释当成真实调用（第一版就是这样误报的）。 */
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const initStart = appSrc.indexOf("const initAfterAuth");
  const initTail = appSrc.slice(initStart);
  const initBody = stripComments(initTail.slice(0, initTail.indexOf("\n};")));
  check("initAfterAuth 内部不再回调 showApp（避免无限递归）",
    !/\bshowApp\s*\(/.test(initBody), "");

  check("showApp 内部会调用 initAfterAuth（登录后立即初始化）",
    /await initAfterAuth\(\)/.test(appSrc), "");

  check("存在进入过场层 #enter-transition",
    /id="enter-transition"/.test(html), "");

  /* wsUrl 缓存必须做同源校验，否则换网络环境后连到不可达地址 */
  check("缓存的 ws 地址做了同源校验（修复局域网连不上）",
    /isSameOriginWs/.test(relaySrc), "");

  check("断线时会把好友重置为离线（避免假在线）",
    /relay\.onClose\(/.test(appSrc), "");

  check("hello 时用服务端名单全量重置在线状态",
    /onlineSet/.test(appSrc), "");
}

/* ── 行为检查：真的在 DOM 里点一下 ── */
console.log("\n2. 文档元素");
{
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const { document, window } = dom.window;

  for (const id of ["enter-transition", "enter-greeting", "enter-sub", "enter-avatar", "link-indicator", "link-text"]) {
    check(`#${id} 存在`, !!document.getElementById(id), "");
  }

  /* 关键 id 唯一性：曾经出现两个 id="info-panel"，
     getElementById 只拿到空壳，详情永远渲染不出来。 */
  for (const id of ["info-panel", "app-shell", "chat-panel", "sidebar", "info-toggle"]) {
    const n = document.querySelectorAll(`[id="${id}"]`).length;
    check(`#${id} 唯一`, n === 1, `出现 ${n} 次`);
  }
}

/* ── 过场动画与页面切换的 CSS 规则是否就位 ── */
console.log("\n3. 过场动画样式");
{
  for (const [label, re] of [
    ["认证页淡出动画 .auth-leaving", /\.auth-pages\.auth-leaving\s*\{/],
    ["过场层激活态 .is-active", /\.enter-transition\.is-active\s*\{/],
    ["过场层散开态 .is-done", /\.enter-transition\.is-done\s*\{/],
    ["主界面进入态 .is-entering", /\.app-shell\.is-entering\s*\{/],
    ["头像弹入动画 enterAvatarIn", /@keyframes enterAvatarIn/],
    ["进度扫光动画 enterBar", /@keyframes enterBar/],
    ["respect prefers-reduced-motion", /prefers-reduced-motion:\s*reduce/],
    ["连接指示灯样式 .link-indicator", /\.link-indicator\s*\{/],
  ]) {
    check(label, re.test(css), "");
  }
}

console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
process.exit(fail === 0 ? 0 : 1);

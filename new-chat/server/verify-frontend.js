/**
 * 前端运行时验证
 *
 * 用 jsdom 真实加载 index.html + styles.css + relay-client.js + app.js，
 * 捕获脚本解析错误与初始化异常，并验证移动端页面栈逻辑。
 *
 * 用法：node verify-frontend.js
 */

const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const PUBLIC_DIR = path.join(__dirname, "public");

/*
 * 这个脚本不联网，BASE_URL 只作为 jsdom 的 document URL。
 * 但端口仍要与实际服务一致，否则将来有人照它去连就会连错门
 * （历史上这里写的是 3010，而服务跑在 3101）。
 */
const BASE_URL = process.env.BASE || "http://localhost:3101"; // port-check: fixture

let passed = 0;
let failed = 0;
const errors = [];

function check(label, ok, detail = "") {
  if (ok) { passed += 1; console.log(`   ✓ ${label}${detail ? `  ${detail}` : ""}`); }
  else { failed += 1; console.log(`   ✗ ${label}${detail ? `  ${detail}` : ""}`); }
}

(async () => {
  console.log("\n═══ 前端运行时验证（jsdom）═══\n");

  const html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  const virtualConsole = new VirtualConsole();

  virtualConsole.on("jsdomError", (e) => errors.push(`jsdomError: ${e.message}`));
  virtualConsole.on("error", (...args) => errors.push(`console.error: ${args.join(" ")}`));

  const dom = new JSDOM(html, {
    url: BASE_URL,
    runScripts: "dangerously",
    resources: "usable",
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      // 补齐 jsdom 缺失的浏览器能力，避免误报
      window.indexedDB = undefined;
      window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
      window.HTMLElement.prototype.scrollIntoView = () => {};
      window.crypto = window.crypto || {};
      if (!window.crypto.randomUUID) {
        window.crypto.randomUUID = () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
        });
      }
      if (!window.crypto.subtle) window.crypto.subtle = {};
      window.WebSocket = window.WebSocket || class { constructor() {} send() {} close() {} };
    },
  });

  const { window } = dom;

  // 手动注入脚本，捕获解析错误
  console.log("1. 脚本解析");
  for (const file of ["relay-client.js", "app.js"]) {
    const code = fs.readFileSync(path.join(PUBLIC_DIR, file), "utf8");
    try {
      const script = new window.Function(code);
      script.call(window);
      check(`${file} 解析并执行成功`, true);
    } catch (e) {
      check(`${file} 解析并执行成功`, false, e.message);
    }
  }

  await new Promise((r) => setTimeout(r, 300));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 600));

  console.log("\n2. 关键 DOM 就绪");
  check("图标已注入 SVG（iconPaths 生效）", window.document.querySelectorAll(".icon svg").length > 10,
    `${window.document.querySelectorAll(".icon svg").length} 个`);
  check("左箭头图标已定义（返回按钮）", !!window.document.querySelector("#mobile-back-btn .icon svg") ||
    !!window.document.querySelector("#mobile-back-btn .icon")?.innerHTML);
  check("注册按钮存在", !!window.document.querySelector("#auth-form-register"));
  check("登录表单存在", !!window.document.querySelector("#auth-form-login"));

  console.log("\n3. 移动端页面栈");
  check("侧栏带 mobile-list 类", window.document.querySelector("#sidebar")?.classList.contains("mobile-list"));
  check("返回按钮存在", !!window.document.querySelector("#mobile-back-btn"));

  // 模拟窄屏并触发 resize
  Object.defineProperty(window, "innerWidth", { value: 390, writable: true, configurable: true });
  window.dispatchEvent(new window.Event("resize"));
  await new Promise((r) => setTimeout(r, 150));
  check("窄屏下底部导航显示", window.document.querySelector("#mobile-nav")?.hidden === false);

  Object.defineProperty(window, "innerWidth", { value: 1440, writable: true, configurable: true });
  window.dispatchEvent(new window.Event("resize"));
  await new Promise((r) => setTimeout(r, 150));
  check("宽屏下底部导航隐藏", window.document.querySelector("#mobile-nav")?.hidden === true);

  console.log("\n4. 运行时错误");
  const realErrors = errors.filter((e) => !/Could not load|Not implemented|css|ECONNREFUSED|fetch/i.test(e));
  check("无脚本运行时错误", realErrors.length === 0, realErrors.slice(0, 3).join(" | ") || "无");

  console.log(`\n═══ 前端验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  window.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e);
  process.exit(1);
});

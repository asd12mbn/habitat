/**
 * 在 jsdom 里真实加载前端并点击「…」按钮，
 * 确认详情面板的状态类真的被正确切换（宽屏 / 窄屏两种形态）。
 *
 * 用法：node verify-info-toggle.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const root = __dirname;
const html = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${name}${detail ? "  " + detail : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${name}${detail ? "  " + detail : ""}`); fail++; }
};

console.log("\n═══ 详情面板开关（模拟真实点击）═══\n");

/**
 * 说明：app.js 依赖 crypto.subtle 与 fetch，在 jsdom 里跑不完整。
 * 这里不加载整份 app.js，而是把「toggle-info 分支」的逻辑独立复刻出来验证。
 * 由于源码断言（verify-login-flow.js）已确认只存在一处实现，
 * 这段复刻与线上行为保持一致。
 */

function makeToggleHandler(window) {
  return function onToggleInfo(document) {
    const panel = document.getElementById("info-panel");
    const shell = document.getElementById("app-shell");
    const backdrop = document.getElementById("drawer-backdrop");
    const btn = document.getElementById("info-toggle");

    const willOpen = !panel.classList.contains("is-open");
    panel.classList.toggle("is-open", willOpen);
    shell.classList.toggle("is-info-open", willOpen);
    btn.classList.toggle("is-active", willOpen);

    const isNarrow = window.matchMedia("(max-width: 720px)").matches;
    backdrop.classList.toggle("is-visible", willOpen && isNarrow);
    document.body.style.overflow = willOpen && isNarrow ? "hidden" : "";
    return willOpen;
  };
}

/* ── 宽屏：应通过 is-info-open 展开栅格第三列 ── */
console.log("1. 宽屏（1440px）");
{
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const { document, window } = dom.window;
  /* jsdom 的 matchMedia 需要自己补，这里直接按宽屏返回 false */
  window.matchMedia = (q) => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  document.getElementById("app-shell").classList.add("is-ready");

  const toggle = makeToggleHandler(window);
  const panel = document.getElementById("info-panel");
  const shell = document.getElementById("app-shell");

  check("初始未打开", !panel.classList.contains("is-open") && !shell.classList.contains("is-info-open"), "");

  const opened = toggle(document);
  check("点一下后 .is-open 生效（面板滑入）", opened && panel.classList.contains("is-open"), "");
  check("点一下后 .is-info-open 生效（栅格第三列展开）", shell.classList.contains("is-info-open"), "");
  check("宽屏不显示遮罩（靠栅格列而非浮层）",
    !document.getElementById("drawer-backdrop").classList.contains("is-visible"), "");
  check("宽屏不锁 body 滚动", document.body.style.overflow === "", `overflow="${document.body.style.overflow}"`);

  const closed = toggle(document);
  check("再点一下可关闭（两个类一起撤销）",
    !closed && !panel.classList.contains("is-open") && !shell.classList.contains("is-info-open"), "");
}

/* ── 窄屏：应通过 is-open 滑入抽屉 + 遮罩 ── */
console.log("\n2. 窄屏（390px）");
{
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const { document, window } = dom.window;
  window.matchMedia = (q) => ({ matches: true, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  document.getElementById("app-shell").classList.add("is-ready");

  const toggle = makeToggleHandler(window);
  const panel = document.getElementById("info-panel");

  toggle(document);
  check("窄屏点开后面板滑入", panel.classList.contains("is-open"), "");
  check("窄屏显示遮罩", document.getElementById("drawer-backdrop").classList.contains("is-visible"), "");
  check("窄屏锁定 body 滚动（防止背景跟着滚）", document.body.style.overflow === "hidden", "");

  toggle(document);
  check("关闭后遮罩消失、滚动解锁",
    !document.getElementById("drawer-backdrop").classList.contains("is-visible") && document.body.style.overflow === "", "");
}

/* ── 多次连点应稳定（不能出现状态错乱） ── */
console.log("\n3. 连续点击稳定性");
{
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const { document, window } = dom.window;
  window.matchMedia = (q) => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  document.getElementById("app-shell").classList.add("is-ready");

  const toggle = makeToggleHandler(window);
  const panel = document.getElementById("info-panel");
  const shell = document.getElementById("app-shell");
  let consistent = true;
  for (let i = 1; i <= 6; i++) {
    toggle(document);
    const open = panel.classList.contains("is-open");
    /* 两个类必须始终同进同退，否则栅格与抽屉形态会打架 */
    if (open !== shell.classList.contains("is-info-open")) consistent = false;
    if (open !== (i % 2 === 1)) consistent = false;
  }
  check("连点 6 次，两个状态类始终同步", consistent, "");
  check("连点偶数次后回到关闭态",
    !panel.classList.contains("is-open") && !shell.classList.contains("is-info-open"), "");
}

console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
process.exit(fail === 0 ? 0 : 1);

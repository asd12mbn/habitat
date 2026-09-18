/**
 * 栖息地 · 「不报错但功能失效」回归专项
 *
 * 这类 bug 的共同点：JS 不抛异常，肉眼看不出来，控制台干干净净。
 * 靠读代码和点几下都发现不了，只能把**最终状态**钉死。
 *
 * 本套件守七类高发根因里的前六类：
 *   1. 重复 id —— getElementById 只返回第一个，其余节点永远不更新
 *   2. 同名处理器互相覆盖 —— 两个委托各切一次，状态抵消
 *   3. localStorage 缓存静默生效 —— 换网络后连到旧地址
 *   4. 初始化少调一步 —— 空壳
 *   5. 状态类分布在多个元素 —— 只更新了一个
 *   6. 只置真不重置 —— 断线期间下线的人永远显示在线
 *
 * 静态断言的两个硬要求（都在这项目里踩过）：
 *   · 必须剥注释 —— 注释里讲这个坑的文字本身会命中匹配
 *   · 必须扫全部 public/*.js —— 只读 app.js 会漏掉 relay-client.js 里的读取方
 *
 * 用法：node verify-silent-failures.js
 */

const fs = require("fs");
const path = require("path");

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

const read = (rel) => fs.readFileSync(path.join(__dirname, rel), "utf8");
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
const stripHtml = (s) => s.replace(/<!--[\s\S]*?-->/g, "");

const htmlRaw = read("public/index.html");
const html = stripHtml(htmlRaw);
/* 所有前端脚本合起来看 —— 只读 app.js 会漏掉 relay-client.js */
const jsRaw = ["public/app.js", "public/relay-client.js"].map(read).join("\n/* @file */\n");
const js = stripJs(jsRaw);
const app = stripJs(read("public/app.js"));
const css = read("public/styles.css");

console.log("\n═══ 「不报错但功能失效」回归专项 ═══\n");

/* ── 1. 重复 id ── */
console.log("1. 重复 id（getElementById 静默拿错节点）");
{
  const ids = [...html.matchAll(/\bid=["']([a-zA-Z0-9_-]+)["']/g)].map((m) => m[1]);
  const dup = Object.entries(ids.reduce((a, i) => ((a[i] = (a[i] || 0) + 1), a), {}))
    .filter(([, n]) => n > 1);
  check("index.html 里没有重复 id", dup.length === 0,
    dup.map(([i, n]) => `${i}×${n}`).join(", "));
  check("注释里确实保留了这条坑的说明（防止有人再踩）",
    /不能共用 id="info-panel"/.test(htmlRaw), "");
}

/* ── 2. 同名处理器互相覆盖 ── */
console.log("\n2. 同名 action 分支（两次 toggle 互相抵消）");
{
  const actions = [...app.matchAll(/action === ["']([a-zA-Z0-9_-]+)["']/g)].map((m) => m[1]);
  const dup = Object.entries(actions.reduce((a, i) => ((a[i] = (a[i] || 0) + 1), a), {}))
    .filter(([, n]) => n > 1);
  check("每个 action 只有一个处理分支", dup.length === 0,
    dup.map(([i, n]) => `${i}×${n}`).join(", "));

  /* document 上的委托越多，「同一点击被多处命中」的风险越大。
     这里不硬性限制数量（历史包袱），而是钉住基线 —— 新增一个必须知道后果。 */
  const delegates = (app.match(/document\.addEventListener\(\s*["']click["']/g) || []).length;
  check("document 级 click 委托数量没有悄悄变多（基线 3）", delegates <= 3, `实际 ${delegates}`);
}

/* ── 3. localStorage 地址缓存 ── */
console.log("\n3. localStorage 里的地址缓存（换环境后连到旧地址）");
{
  const lsKeys = [...new Set([...js.matchAll(/localStorage\.(?:get|set)Item\(\s*["']([^"']+)["']/g)]
    .map((m) => m[1]))];
  const urlIsh = lsKeys.filter((k) => /url|base|host|addr|endpoint|ws/i.test(k));
  check("确实有地址类缓存（说明这条规则不是空跑）", urlIsh.length > 0, urlIsh.join(", "));
  for (const k of urlIsh) {
    /* 读取方必须做同源校验；没有读取方的写入是死代码，也算问题 */
    const readRe = new RegExp(`getItem\\(\\s*["']${k}["']\\s*\\)`);
    const isRead = readRe.test(js);
    /* 允许跨行：读取语句和校验往往隔着一行注释 */
    const guarded = new RegExp(`${k}[\\s\\S]{0,300}?isSameOrigin`).test(js);
    if (!isRead) {
      check(`${k} 要么被读要么删掉（写而不读是死代码）`, false, "只有 setItem，没有 getItem");
    } else {
      check(`${k} 读取时有同源校验`, guarded, "");
    }
  }
  /* 不同源就丢弃，而不是继续用 */
  check("非同源的缓存会被清掉而不是留着", /if \(saved\) localStorage\.removeItem\(/.test(js), "");
}

/* ── 6. 只置真不重置 ── */
console.log("\n4. 在线名单是全量重置而不是只置真");
{
  const i = app.indexOf("onlineUsers");
  const body = app.slice(Math.max(0, i - 800), i + 1200);
  check("hello 用服务端名单全量重置",
    /new Set\([^)]*onlineUsers[^)]*\)/.test(body) && /onlineSet\.has/.test(body), "");
  check("重置时同时清掉 status（否则旧状态残留）",
    /\?\s*\(statusMap\[[^\]]+\] \|\| ["']online["']\)\s*:\s*["']offline["']/.test(body), "");

  const ci = app.indexOf("onClose(");
  const closeBody = ci >= 0 ? app.slice(ci, ci + 900) : "";
  check("断线时把好友统一置离线（不显示假在线）", /online\s*=\s*false/.test(closeBody), "");
}

/* ── 5. 状态类分布在多个元素：连点必须回到原态 ── */
console.log("\n5. 状态类同进同退（连点偶数次回到关闭）");
{
  /* 详情面板的状态分散在四个地方：面板自身 .is-open、外壳 .is-info-open
     （宽屏靠栅格列展开）、触发按钮 .is-active、窄屏遮罩 .is-visible。
     漏掉任何一个都会「类加了但没效果」。 */
  const ti = app.indexOf('action === "toggle-info"');
  const win = ti >= 0 ? app.slice(ti, ti + 900) : "";
  check("toggle-info 分支存在", ti >= 0, "");
  for (const cls of ["is-open", "is-info-open", "is-active", "is-visible"]) {
    check(`toggle-info 同时维护 .${cls}`, win.includes(cls), "");
  }
  /* 必须用「目标状态」而不是 toggle() 的返回值，
     否则两处 toggle 会互相抵消（这就是当年面板点不开的原因）。 */
  /* 光有 willOpen 这个变量不算数 —— 它必须是从**当前状态**推导出来的。
     写成常量（或各处的 toggle() 返回值）都会让多处切换互相抵消。 */
  check("先算出目标状态再统一施加（不是各处各自 toggle）",
    /const willOpen\s*=/.test(win) && /toggle\([^,]+,\s*willOpen\)/.test(win), "");
  check("目标状态是从当前 DOM 推导的（不是写死的常量）",
    /const willOpen\s*=\s*[^;]*classList\.contains\(/.test(win), "");
}

/* ── 运行时：jsdom 里真的数一遍重复 id ── */
async function runtimeDomTest() {
  console.log("\n6. 运行时 DOM（jsdom 真实渲染后数一遍）");
  let dom;
  try {
    const { JSDOM, VirtualConsole } = require("jsdom");
    const virtualConsole = new VirtualConsole();
    dom = new JSDOM(htmlRaw, {
      url: "https://localhost/",
      runScripts: "dangerously",
      resources: "usable",
      pretendToBeVisual: true,
      virtualConsole,
      beforeParse(window) {
        window.indexedDB = undefined;
        window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
        window.HTMLElement.prototype.scrollIntoView = () => {};
        window.crypto = window.crypto || {};
        if (!window.crypto.randomUUID) window.crypto.randomUUID = () => "x".repeat(36);
        if (!window.crypto.subtle) window.crypto.subtle = {};
        window.WebSocket = window.WebSocket || class { constructor() {} send() {} close() {} };
        /* jsdom 自己也会触发一次 DOMContentLoaded。若再手动 dispatch 一次，
           app.js 会被初始化两遍、click 委托注册两遍 ——
           于是「点一下 toggle」被处理两次、状态自相抵消，
           看起来就像产品有 bug，其实是脚手架的问题。 */
        window.__domReady = false;
        window.document.addEventListener("DOMContentLoaded", () => { window.__domReady = true; });
      },
    });
    const { window } = dom;
    for (const f of ["relay-client.js", "app.js"]) {
      new window.Function(read(`public/${f}`)).call(window);
    }
    await new Promise((r) => setTimeout(r, 600));
    if (!window.__domReady) window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));

    /* 静态检查扫不到「JS 动态注入后产生的重复 id」，只能运行时数 */
    const counts = new Map();
    for (const el of window.document.querySelectorAll("[id]")) {
      counts.set(el.id, (counts.get(el.id) || 0) + 1);
    }
    const dup = [...counts.entries()].filter(([, n]) => n > 1);
    check("渲染后的 DOM 里没有重复 id", dup.length === 0,
      dup.slice(0, 6).map(([i, n]) => `${i}×${n}`).join(", "));

    check("详情面板只有一个（不是空壳 + 内容两个）",
      window.document.querySelectorAll("#info-panel").length === 1,
      `${window.document.querySelectorAll("#info-panel").length} 个`);

    /* 「添加好友」点一次应当既收起抽屉又给提示 —— 两个副作用都在唯一分支里 */
    const addBtn = window.document.querySelector('[data-action="add-friend"]');
    check("页面上存在「添加好友」按钮", !!addBtn, "");
    if (addBtn) {
      addBtn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 250));
      const toast = window.document.querySelector("#toast") || window.document.querySelector(".toast");
      check("点击「添加好友」有可见反馈（不会点了没反应）",
        !!toast && !toast.hidden && String(toast.textContent || "").length > 0,
        toast ? `"${(toast.textContent || "").trim().slice(0, 30)}" hidden=${toast.hidden}` : "无 toast 节点");
    }

    /* 详情面板：连点偶数次必须回到原态，且三个状态类始终同进同退。
       这是「两处 toggle 互相抵消」唯一可靠的测法 ——
       静态断言只能看形状，看不出抵消。 */
    const toggleBtn = window.document.querySelector('[data-action="toggle-info"]')
      || window.document.querySelector("#info-toggle");
    const panel = window.document.querySelector("#info-panel");
    const shell = window.document.querySelector(".app-shell");
    const trigger = window.document.querySelector("#info-toggle");
    check("存在详情面板开关", !!(toggleBtn && panel && shell), "");
    if (toggleBtn && panel && shell) {
      const snap = () => ({
        open: panel.classList.contains("is-open"),
        info: shell.classList.contains("is-info-open"),
        active: trigger ? trigger.classList.contains("is-active") : null,
      });
      const click = async () => {
        toggleBtn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 120));
      };
      const s0 = snap();
      await click();
      const s1 = snap();
      await click();
      const s2 = snap();

      check("点一次确实切换了状态", s1.open !== s0.open, `${s0.open} → ${s1.open}`);
      check("连点两次回到原态（没有互相抵消）",
        JSON.stringify(s2) === JSON.stringify(s0), `${JSON.stringify(s0)} vs ${JSON.stringify(s2)}`);
      check("三个状态类始终同进同退",
        s1.open === s1.info && (s1.active === null || s1.active === s1.open),
        JSON.stringify(s1));
    }
  } catch (error) {
    failed += 1;
    console.log(`   ✗ jsdom 运行时检查异常: ${error.message}`);
  } finally {
    try { dom?.window.close(); } catch { /* 忽略 */ }
  }
}

/* ── 附：CSS 里定义但 JS 从不切换的状态类（死样式 / 忘了接线） ── */
console.log("\n附. CSS 定义但 JS 从未切换的 is-* 类");
{
  const classes = new Set([...css.matchAll(/\.(is-[a-z0-9-]+)/g)].map((m) => m[1]));
  const unused = [...classes].filter((c) => !jsRaw.includes(c));
  console.log(`   CSS 定义 ${classes.size} 个，JS 从未出现 ${unused.length} 个：${unused.join(", ") || "（无）"}`);
}

(async () => {
  await runtimeDomTest();
  console.log(`\n═══ 静默失效回归完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  process.exit(failed === 0 ? 0 : 1);
})();

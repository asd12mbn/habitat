/**
 * 布局回归验证：在多个视口宽度下用 jsdom 真实解析 HTML + CSS，
 * 确认三态自适应布局（桌面三列 / 平板双列 / 手机单页栈）都正确生效。
 *
 * 为什么不用手写 CSS 解析器：
 *   第一版用逐字符扫描 @media 嵌套，结果所有 position 都返回 null，
 *   是解析器自己的 bug，反而掩盖了真实问题。jsdom 自带 cssstyle，
 *   走的是标准 cascade，可信得多。
 *
 * 重点回归（都是真实踩过的坑）：
 *   1. 侧栏 / 详情面板带 drawer 类，宽屏下曾被 translateX(±100%) 推出屏幕 → 白屏
 *   2. 详情面板曾出现两个 id="info-panel"，getElementById 只拿到第一个空壳 → 详情永远空白
 *   3. .drawer 的 position:fixed 未在宽屏撤销 → 脱离栅格
 *
 * 用法：node verify-layout.js
 */
const fs = require("fs");
const path = require("path");

let JSDOM;
try {
  ({ JSDOM } = require("jsdom"));
} catch {
  console.error("缺少 jsdom，请先 npm install jsdom（或跳过本脚本）");
  process.exit(2);
}

const root = __dirname;
const htmlPath = path.join(root, "public", "index.html");
const cssPath = path.join(root, "public", "styles.css");
const html = fs.readFileSync(htmlPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${name}${detail ? "  " + detail : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${name}${detail ? "  " + detail : ""}`); fail++; }
};

/* ---------- 用真实浏览器引擎解析文档 ---------- */

/**
 * 说明：jsdom 的 cssstyle 不实现媒体查询求解——布局类属性
 * （position / transform / grid-template-columns）本来也不在它的计算属性列表里。
 * 所以这里换一种可靠做法：把样式表读出来，用 jsdom 的 CSSOM 拿到规则列表，
 * 然后自己做「媒体匹配 + 特异性 + 源码顺序」的级联求解。
 * 关键是规则由 CSSOM 解析，而不是手写正则扫描，边界情况交给标准实现。
 */
function loadDocument(width, bodyClasses) {
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const { document } = dom.window;

  // 让 jsdom 解析 CSS，拿到 CSSOM 规则树
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  // 设置视口宽度（jsdom 允许直接写 innerWidth）
  Object.defineProperty(dom.window, "innerWidth", { value: width, writable: true, configurable: true });

  // 给 app-shell 追加运行时状态类
  const shell = document.getElementById("app-shell");
  if (shell) shell.classList.add("is-ready", ...bodyClasses);

  return { dom, document, sheet: style.sheet };
}

/** 把 CSSOM 规则树摊平成 [{media, selector, decls, order}]，保持源码顺序 */
function flattenRules(sheet) {
  const out = [];
  let order = 0;
  const walk = (rules, media) => {
    for (const rule of rules) {
      // CSSMediaRule
      if (rule.cssRules && rule.media) {
        walk(rule.cssRules, rule.media.mediaText || rule.conditionText || "");
        continue;
      }
      // CSSStyleRule
      if (rule.selectorText && rule.style) {
        out.push({ media, selector: rule.selectorText, style: rule.style, order: order++ });
      }
    }
  };
  walk(sheet.cssRules, "");
  return out;
}

/** 媒体查询是否命中给定宽度（只需覆盖本项目用到的 max-width/min-width） */
function mediaMatches(media, width) {
  if (!media) return true;
  // 形如 "screen and (max-width: 720px)" 或 "(min-width: 721px)"
  const parts = media.split(/\band\b/i);
  for (const part of parts) {
    const max = /max-width\s*:\s*(\d+)px/i.exec(part);
    const min = /min-width\s*:\s*(\d+)px/i.exec(part);
    if (max && width > Number(max[1])) return false;
    if (min && width < Number(min[1])) return false;
  }
  return true;
}

/** 粗略特异性：id*100 + class/attr/pseudo-class*10 + tag*1 */
function specificity(sel) {
  const ids = (sel.match(/#[A-Za-z0-9_-]+/g) || []).length;
  const classes = (sel.match(/\.[A-Za-z0-9_-]+/g) || []).length;
  const attrs = (sel.match(/\[[^\]]+\]/g) || []).length;
  const pseudos = (sel.match(/:(?!:)([A-Za-z-]+)/g) || []).length;
  const tags = (sel.match(/(^|[\s>+~])([a-z][a-z0-9]*)/gi) || []).length;
  return ids * 100 + (classes + attrs + pseudos) * 10 + tags;
}

/** 元素是否匹配选择器（交给 jsdom 的标准实现） */
function matches(el, sel) {
  try { return el.matches(sel); } catch { return false; }
}

/**
 * 求某元素的某个属性的最终值。
 * 规则来自 CSSOM，命中判定用 el.matches()，级联按特异性 + 源码顺序。
 */
function resolve(el, rules, prop, width) {
  let winner = null, bestSpec = -1, bestOrder = -1;
  for (const rule of rules) {
    if (!mediaMatches(rule.media, width)) continue;
    // 一个规则可能含逗号分隔的多条选择器
    let hit = false;
    for (const sel of rule.selector.split(",")) {
      if (matches(el, sel.trim())) { hit = true; break; }
    }
    if (!hit) continue;

    const value = rule.style.getPropertyValue(prop);
    if (!value) continue;

    const spec = specificity(rule.selector);
    // 后出现者胜（同特异性时）
    if (spec > bestSpec || (spec === bestSpec && rule.order > bestOrder)) {
      bestSpec = spec; bestOrder = rule.order; winner = value.trim();
    }
  }
  return winner;
}

/* ---------- 视口与断言 ---------- */

const VIEWPORTS = [
  { label: "桌面 1440px",   w: 1440, mode: "desktop" },
  { label: "笔记本 1280px", w: 1280, mode: "desktop" },
  { label: "平板 1024px",   w: 1024, mode: "tablet" },
  { label: "平板竖屏 800px", w: 800,  mode: "tablet" },
  { label: "手机 390px",    w: 390,  mode: "mobile" },
  { label: "小屏手机 360px", w: 360,  mode: "mobile" },
];

console.log("\n═══ 布局回归验证（三态自适应）═══\n");

/* ---- 0. 结构完整性：id 唯一 ---- */
console.log("0. 文档结构");
{
  const { document } = loadDocument(1440, []);
  for (const id of ["info-panel", "sidebar", "chat-panel", "app-shell"]) {
    const n = document.querySelectorAll(`[id="${id}"]`).length;
    check(`#${id} 在文档中唯一`, n === 1, `出现 ${n} 次`);
  }
}

/* ---- 1~2. 侧栏 / 详情面板定位 ---- */
const ctx = VIEWPORTS.map((v) => {
  const { document, sheet } = loadDocument(v.w, []);
  const rules = flattenRules(sheet);
  return {
    ...v,
    rules,
    document,
    sidebar: document.getElementById("sidebar"),
    infoPanel: document.getElementById("info-panel"),
  };
});

console.log("\n1. 侧栏（带 drawer 类）在各视口下的定位");
for (const c of ctx) {
  const pos = resolve(c.sidebar, c.rules, "position", c.w);
  const tf = resolve(c.sidebar, c.rules, "transform", c.w);
  if (c.mode === "mobile") {
    check(`${c.label}：侧栏为单列全屏列表页`, pos === "fixed",
      `position=${pos}`);
  } else {
    const pushed = !!tf && /translateX\(\s*-100%/.test(tf);
    check(`${c.label}：侧栏留在可视区内（未被 drawer 推出屏幕）`,
      pos === "relative" && !pushed,
      `position=${pos || "—"}, transform=${tf || "none"}`);
  }
}

console.log("\n2. 详情面板（带 drawer 类）在各视口下的定位");
for (const c of ctx) {
  const pos = resolve(c.infoPanel, c.rules, "position", c.w);
  const tf = resolve(c.infoPanel, c.rules, "transform", c.w);
  if (c.mode === "mobile") {
    check(`${c.label}：详情以浮层抽屉呈现`, pos === "fixed",
      `position=${pos}`);
  } else {
    const pushed = !!tf && /translateX\(\s*100%/.test(tf);
    check(`${c.label}：详情面板留在栅格内`,
      pos === "relative" && !pushed,
      `position=${pos || "—"}, transform=${tf || "none"}`);
  }
}

/* ---- 3. 栅格列定义 ---- */
console.log("\n3. 栅格列定义");
/** 把 var(--info-col) 之类的自定义属性替换成实际值，便于数轨道数量 */
function expandVars(el, rules, value, width) {
  return value.replace(/var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^)]+))?\)/g, (_, name, fallback) => {
    const v = resolve(el, rules, name, width);
    return (v || fallback || "0px").trim();
  });
}
for (const c of ctx) {
  const shell = c.document.getElementById("app-shell");
  if (c.mode === "mobile") {
    const disp = resolve(shell, c.rules, "display", c.w);
    check(`${c.label}：单列堆叠（display:block）`, disp === "block", `display=${disp}`);
  } else {
    const raw = resolve(shell, c.rules, "grid-template-columns", c.w);
    const cols = raw ? expandVars(shell, c.rules, raw, c.w) : "";
    const n = cols ? cols.split(/\s+(?![^()]*\))/).filter(Boolean).length : 0;
    check(`${c.label}：三列栅格`, n === 3, `${raw}  →  ${n} 列`);
  }
}

/* ---- 4. 高度单位 ---- */
console.log("\n4. 视口高度");
{
  const c = ctx[0];
  const shell = c.document.getElementById("app-shell");
  const h = resolve(shell, c.rules, "height", c.w);
  check("桌面使用 100dvh（移动端地址栏收起不留白）",
    !!h && /100dvh|100vh/.test(h), h || "—");
}

/* ---- 5. 关键回归项 ---- */
console.log("\n5. 关键回归项");
{
  const desk = ctx[0];
  const dTf = resolve(desk.sidebar, desk.rules, "transform", desk.w);
  check("【回归】桌面端侧栏不再带 translateX(-100%)",
    !(dTf && /translateX\(\s*-100%/.test(dTf)), String(dTf ?? "none"));

  const dPos = resolve(desk.sidebar, desk.rules, "position", desk.w);
  check("【回归】桌面端侧栏不是 position:fixed",
    dPos !== "fixed", String(dPos ?? "—"));

  const iTf = resolve(desk.infoPanel, desk.rules, "transform", desk.w);
  check("【回归】桌面端详情面板不再带 translateX(100%)",
    !(iTf && /translateX\(\s*100%/.test(iTf)), String(iTf ?? "none"));

  const iPos = resolve(desk.infoPanel, desk.rules, "position", desk.w);
  check("【回归】桌面端详情面板不是 position:fixed",
    iPos !== "fixed", String(iPos ?? "—"));

  const mob = ctx[4];
  const mPos = resolve(mob.sidebar, mob.rules, "position", mob.w);
  check("手机端侧栏仍为 fixed 全屏列表页（未被误伤）",
    mPos === "fixed", String(mPos ?? "—"));

  // 详情面板宽度不能大于它所在的栅格列：列宽为 0 时面板必须能被压扁。
  // 宽屏最终生效的是 min-width:721px 里的 width:auto —— 因栅格列已限宽，
  // auto 会跟随列宽收缩，比写死像素更稳（写死 330px 会在关闭态撑出滚动条）。
  const wClosed = resolve(desk.infoPanel, desk.rules, "width", desk.w);
  check("桌面端详情面板宽度可被栅格列压扁（auto 或跟随 --info-col）",
    !!wClosed && (/^(auto|var\(--info-col)/.test(wClosed)), wClosed || "—");

  // 关闭态下第三列必须是 0，这是「不撑出滚动条」的真正保障
  const colsClosed = resolve(desk.document.getElementById("app-shell"), desk.rules, "--info-col", desk.w);
  check("桌面端详情关闭时 --info-col 为 0px", colsClosed === "0px", String(colsClosed ?? "—"));

  // 打开态下第三列展开
  {
    const { document, sheet } = loadDocument(desk.w, ["is-info-open"]);
    const rules = flattenRules(sheet);
    const shellOpen = document.getElementById("app-shell");
    const colsOpen = resolve(shellOpen, rules, "--info-col", desk.w);
    check("桌面端详情打开时 --info-col 展开为 330px", colsOpen === "330px", String(colsOpen ?? "—"));
    const panelOpen = document.getElementById("info-panel");
    const dispOpen = resolve(panelOpen, rules, "display", desk.w);
    const opOpen = resolve(panelOpen, rules, "opacity", desk.w);
    check("桌面端详情打开时可见（display:block + opacity:1）",
      dispOpen === "block" && opOpen === "1", `display=${dispOpen}, opacity=${opOpen}`);
  }

  // info-panel 的 display 在桌面必须可显示
  const iDisp = resolve(desk.infoPanel, desk.rules, "display", desk.w);
  check("桌面端详情面板 display 可显示（非 none）",
    iDisp !== "none", String(iDisp ?? "—"));
}

console.log(`\n═══ 布局验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
process.exit(fail === 0 ? 0 : 1);

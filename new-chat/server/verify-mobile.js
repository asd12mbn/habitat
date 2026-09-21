/**
 * 手机端交互验证。
 *
 * 针对用户反馈：「手机端 UI 适配的东西，比如『我』点击无反应」。
 *
 * 根因：底部导航把「我」和「设置」**都**接到了 #info-panel，
 * 而 #info-panel 是「当前会话的联系人详情」（标题「会话详情 / 隐私与共享」，
 * 内容是好友的头像、昵称、以及「删除好友」这类操作）。
 * 于是：
 *   · 点「我」    → 看到的是**好友**的资料，不是自己
 *   · 点「设置」  → 打开的又是同一块面板
 * 两个 tab 指向同一对象，从用户视角就是「点了没反应」——屏幕内容根本没变。
 *
 * 这类故障**控制台不报任何错**，只有断言「点了之后界面到底变成什么」才能抓到，
 * 所以这里用 jsdom 真实点击底部导航，逐一核对落点。
 *
 * 用法：node verify-mobile.js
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
const appSrc = fs.readFileSync(path.join(root, "public", "app.js"), "utf8");
const relaySrc = fs.readFileSync(path.join(root, "public", "relay-client.js"), "utf8");
const cssSrc = fs.readFileSync(path.join(root, "public", "styles.css"), "utf8");
const htmlSrc = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
/* 文件下方既有代码一直用短名 html，保留别名免得动一大片 */
const html = htmlSrc;

const MOBILE_W = 390;

(async () => {
  console.log("\n═══ 手机端交互验证 ═══\n");

  /* ══ 一、静态结构：底部导航的每个 tab 必须有明确且互不相同的落点 ══ */
  console.log("1. 底部导航结构");

  const navMatch = html.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/);
  const navHtml = navMatch ? navMatch[0] : "";
  check("找到底部导航容器", navHtml.length > 0, "");

  const tabs = [...navHtml.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);
  /* 「我」和「设置」已移除（用户要求）：个人主页改从侧栏顶部的头像/昵称那一行
     进（那里本来就是 open-profile），底部不再单占一格。
     现在只剩「消息 / 好友」两个页面级 tab，外加一个「加好友」动作按钮
     （它没有 data-tab，所以不在这里出现）。 */
  check("底部导航只剩 消息 / 好友 两个 tab",
    tabs.length === 2 && tabs.includes("chats") && tabs.includes("contacts"),
    tabs.join(", "));

  /* 关键断言：源码里不能再出现「settings 与 profile 走同一分支」的写法。
     注意切片边界要取到监听器的收尾 `});`，不能切到 rememberMobileOrigin ——
     那个函数名正好出现在 profile 分支这一行的**末尾**，
     用它当右边界会把要匹配的内容一起切掉，导致断言假失败。 */
  const navHandlerIdx = appSrc.indexOf('mobileNav?.addEventListener("click"');
  const navHandlerEnd = appSrc.indexOf("\n});", navHandlerIdx);
  const navHandler = navHandlerIdx > -1
    ? appSrc.slice(navHandlerIdx, navHandlerEnd > -1 ? navHandlerEnd : navHandlerIdx + 2000)
    : "";
  check("找到底部导航点击处理器", navHandler.length > 0,
    navHandler.length ? "" : "未找到 mobileNav 的 click 监听");

  check("「设置」与「我」不再落到同一个面板",
    !/tab\s*===\s*"settings"\s*\|\|\s*tab\s*===\s*"profile"/.test(navHandler),
    /tab\s*===\s*"settings"\s*\|\|\s*tab\s*===\s*"profile"/.test(navHandler)
      ? "仍存在 tab === 'settings' || tab === 'profile' 的合并分支" : "");

  check("「我」打开的是个人主页弹窗（openProfileModal）",
    /tab\s*===\s*"profile"[\s\S]{0,160}openProfileModal\(\s*["']profile["']/.test(navHandler), "");

  check("「设置」打开的是设置分区（openProfileModal prefs）",
    /tab\s*===\s*"settings"[\s\S]{0,160}openProfileModal\(\s*["']prefs["']/.test(navHandler), "");

  /* info-panel 是「当前会话详情」，不应再被底部导航当作「我/设置」的目标 */
  check("「我」不再指向 #info-panel（那是会话详情，展示的是好友资料）",
    !/tab\s*===\s*"profile"[\s\S]{0,160}openDrawer\(\s*infoPanel/.test(navHandler), "");

  /* ══ 二、触控可用性：手机上这些弹窗必须铺满视口、按钮够大 ══ */
  console.log("\n2. 手机端弹窗与触控尺寸（CSS）");

  /* 用 jsdom 的 CSSOM 解析，而不是正则扫字符串 —— 手写解析器曾把真问题掩盖掉 */
  const cssDom = new JSDOM(`<!doctype html><html><head></head><body></body></html>`);
  const styleEl = cssDom.window.document.createElement("style");
  styleEl.textContent = cssSrc;
  cssDom.window.document.head.appendChild(styleEl);

  /** 收集「在 ≤720px 下生效」的规则（媒体块内的 + 无媒体查询的） */
  const mobileRules = [];
  const walk = (rules, inMobile) => {
    for (const rule of rules) {
      if (rule.type === 4 /* CSSMediaRule */) {
        const q = rule.conditionText || rule.media?.mediaText || "";
        const isMobile = /max-width:\s*720px/.test(q);
        walk(rule.cssRules, inMobile || isMobile);
      } else if (rule.type === 1 /* CSSStyleRule */) {
        if (inMobile) mobileRules.push(rule);
      }
    }
  };
  walk(styleEl.sheet.cssRules, false);
  check("解析到手机端（≤720px）媒体规则", mobileRules.length > 0, `${mobileRules.length} 条`);

  /** 在手机端规则里找某选择器的声明 */
  const findMobileDecl = (selector) =>
    mobileRules.find((r) => [...r.selectorText.split(",")].some((s) => s.trim() === selector));

  for (const sel of ["#profile-backdrop", "#privacy-backdrop", "#about-backdrop"]) {
    const rule = findMobileDecl(sel);
    const decls = rule ? rule.style : null;
    check(`${sel} 在手机上改为铺满视口（padding 归零）`,
      !!decls && (decls.getPropertyValue("padding") === "0" || decls.getPropertyValue("align-items") === "stretch"),
      decls ? `padding=${decls.getPropertyValue("padding")} align-items=${decls.getPropertyValue("align-items")}` : "未找到该选择器的手机端规则");
  }

  const profileModalMobile = findMobileDecl(".profile-modal");
  check(".profile-modal 在手机上取消 max-width 限制（铺满）",
    !!profileModalMobile && profileModalMobile.style.getPropertyValue("max-width") === "none",
    profileModalMobile ? `max-width=${profileModalMobile.style.getPropertyValue("max-width")}` : "未找到手机端 .profile-modal 规则");

  /* 触控热区：底部导航项与弹窗内的 tab 都要够高 */
  const navItemRule = findMobileDecl(".nav-item");
  const profileTabRule = findMobileDecl(".profile-tab");
  const tabMinH = profileTabRule ? parseFloat(profileTabRule.style.getPropertyValue("min-height")) : NaN;
  check("手机上个人主页的 tab 触控高度 ≥44px",
    Number.isFinite(tabMinH) && tabMinH >= 44,
    Number.isFinite(tabMinH) ? `${tabMinH}px` : "未声明 min-height");

  /* 输入框字号 ≥16px，否则 iOS 聚焦会强制缩放页面（视觉上像「点歪了」） */
  const fieldInputRule = mobileRules.find((r) => /\.profile-modal\s+\.field\s+input/.test(r.selectorText));
  const inputFont = fieldInputRule ? parseFloat(fieldInputRule.style.getPropertyValue("font-size")) : NaN;
  check("手机上个人主页输入框字号 ≥16px（防 iOS 聚焦缩放）",
    Number.isFinite(inputFont) && inputFont >= 16,
    Number.isFinite(inputFont) ? `${inputFont}px` : "未声明 font-size");

  /* ══ 三、运行时：手机视口下真实点击底部导航 ══ */
  console.log("\n3. 运行时点击（jsdom，视口 390px）");

  const virtualConsole = new VirtualConsole();
  const jsErrors = [];
  virtualConsole.on("jsdomError", (e) => jsErrors.push(e.message));

  const dom = new JSDOM(html, {
    url: "http://localhost:3101", // port-check: fixture (jsdom 文档地址)
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;

  /* 手机视口：matchMedia 必须真实回答 (max-width: 720px)，
     否则 toggle-info 等按断点分流的逻辑会走桌面分支，测不到手机行为。 */
  window.matchMedia = (q) => ({
    matches: /max-width:\s*720px/.test(String(q)),
    media: String(q),
    addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  });
  window.crypto = window.crypto || {};
  window.crypto.getRandomValues = window.crypto.getRandomValues || ((arr) => {
    for (let i = 0; i < arr.length; i++) arr[i] = (i * 7 + 13) & 255; return arr;
  });
  Object.defineProperty(window.crypto, "subtle", {
    value: {
      async generateKey() { return { privateKey: { k: "priv" }, publicKey: { k: "pub" } }; },
      async exportKey() { return new Uint8Array([1, 2, 3, 4]).buffer; },
      async importKey() { return { k: "p" }; },
      async deriveKey() { return { k: "s" }; },
      async encrypt(_a, _k, d) { return new Uint8Array(d).buffer; },
      async decrypt(_a, _k, d) { return new Uint8Array(d).buffer; },
    },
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
    const u = String(url);
    let body = {};
    if (u.includes("/api/users")) body = { users: [
      { id: "srv-bob", username: "bob", displayName: "鲍勃", avatar: "鲍", bio: "", online: true },
    ], total: 1 };
    else if (u.includes("/api/me")) body = {
      user: { id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱" },
      wsUrl: "ws://localhost:3101/relay", iceServers: [], // port-check: fixture
    };
    else if (u.includes("/api/ws-ticket")) body = { ticket: "t", expiresIn: 1000 };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };

  window.localStorage.clear();
  window.localStorage.setItem("habitat_token", "fake-token");
  window.localStorage.setItem("habitat_user", JSON.stringify({
    id: "srv-alice", username: "alice", displayName: "爱丽丝", avatar: "爱",
  }));
  Object.defineProperty(window, "innerWidth", { value: MOBILE_W, writable: true, configurable: true });

  const relayScript = window.document.createElement("script");
  relayScript.textContent = relaySrc;
  window.document.head.appendChild(relayScript);
  const appScript = window.document.createElement("script");
  appScript.textContent = appSrc;
  window.document.head.appendChild(appScript);
  window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(500);

  const d = window.document;
  const nav = d.getElementById("mobile-nav");
  const profileBackdrop = d.getElementById("profile-backdrop");
  const infoPanel = d.getElementById("info-panel");
  const sidebar = d.getElementById("sidebar");

  check("手机视口下底部导航可见", nav && !nav.hidden, nav?.hidden ? "hidden=true" : "");
  check("应用初始化无致命错误",
    jsErrors.filter((e) => !/Not implemented|Could not parse CSS/i.test(e)).length === 0,
    jsErrors.filter((e) => !/Not implemented|Could not parse CSS/i.test(e))[0] || "");

  const clickNav = async (tab) => {
    const btn = nav?.querySelector(`[data-tab="${tab}"]`);
    if (!btn) return false;
    btn.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    await wait(150);
    return true;
  };
  const closeProfile = async () => {
    d.querySelector('[data-action="close-profile"]')?.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    await wait(80);
  };

  /* —— 个人主页入口：底部已无「我」，改从侧栏顶部的头像 / 昵称那一行进 ——
     （用户明确要求：「栖息地」那一栏改成个人入口） */
  const selfEntry = d.querySelector(".profile-enter") || d.querySelector(".profile-row .avatar");
  check("侧栏顶部有个人主页入口", !!selfEntry, selfEntry ? selfEntry.className : "未找到");
  const activePtab = d.querySelector(".profile-tab.is-active")?.dataset?.ptab;
  if (selfEntry) {
    selfEntry.click();
    await wait(220);
    check("点个人主页入口有反应（弹窗打开）", profileBackdrop.hidden === false,
      profileBackdrop.hidden ? "弹窗仍是 hidden，点了没反应" : "");
    const ptab = d.querySelector(".profile-tab.is-active")?.dataset?.ptab;
    check("落在「资料」分区（不是好友详情）", ptab === "profile", `实际 ${ptab}`);
    check("不会误开联系人详情面板",
      !infoPanel.classList.contains("is-open"),
      infoPanel.classList.contains("is-open") ? "#info-panel 被误打开了" : "");
    await closeProfile();
  }

  /* —— 弹窗关闭后高亮**应该保留** ——
     高亮现在跟着板块走：关掉弹窗后用户仍在「消息」板块，
     高亮消失反而让人不知道自己在哪。
     （旧版本这里断言「无残留高亮」，因为「我」是弹窗式 tab；那个 tab 已移除。） */
  check("弹窗关闭后仍停在「消息」板块（高亮保留）",
    nav.querySelectorAll(".nav-item.is-active").length === 1
    && nav.querySelector(".nav-item.is-active")?.dataset?.tab === "chats",
    [...nav.querySelectorAll(".nav-item.is-active")].map((b) => b.dataset.tab).join(",") || "(无)");

  /* —— 点「好友」：切到**好友板块**，不是打开抽屉 ——
     手机端侧边栏本身就是全屏列表页，再 openDrawer 会盖一层遮罩，
     表现就是「点了没反应」。现在改成切换板块内容。 */
  await clickNav("contacts");
  const headingContacts = d.querySelector(".sidebar-section .section-heading > span")?.textContent;
  check("点「好友」切到好友板块（标题变成「好友」）",
    headingContacts === "好友", headingContacts || "(取不到)");
  check("点「好友」不再盖遮罩（侧栏本身就是列表页）",
    !d.getElementById("drawer-backdrop").classList.contains("is-visible"), "");
  await clickNav("chats");
  const headingChats = d.querySelector(".sidebar-section .section-heading > span")?.textContent;
  check("点「消息」切回会话板块（标题变回「消息」）",
    headingChats === "消息", headingChats || "(取不到)");

  /* —— 全屏弹窗打开时，返回键应先关弹窗而不是退出 —— */
  d.querySelector(".profile-enter")?.click();
  await wait(220);
  check("打开个人主页后弹窗可见", profileBackdrop.hidden === false, "");
  window.dispatchEvent(new window.PopStateEvent("popstate", { state: {} }));
  await wait(120);
  check("手机返回键先关闭全屏弹窗（而非退出页面）",
    profileBackdrop.hidden === true,
    profileBackdrop.hidden ? "" : "返回键未关闭弹窗");

  /* —— 侧栏头像也能打开个人主页（另一条入口） —— */
  const avatarEntry = d.querySelector('.sidebar [data-action="open-profile"]');
  check("侧栏头像带 open-profile 入口", !!avatarEntry, "");
  if (avatarEntry) {
    avatarEntry.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    await wait(150);
    check("点侧栏头像打开个人主页", profileBackdrop.hidden === false, "");
  }

  /* —— 返回列表必须解除「正在查看」状态 ——
     这是「电脑端有、手机端没有」的一个根因：
     手机上「列表」和「聊天」是两块独立屏幕，返回列表后你并没有在看那个会话；
     但 activeId 留着的话，新消息进来时
         const activelyViewing = key === activeId && !document.hidden;
     会判定成「正盯着聊天」，于是**既不加未读气泡、也不弹提示**。
     桌面端列表与聊天同屏、压根没有「返回列表」这个动作，所以那边一直是对的。

     activeId 是 IIFE 内部的 let，外部拿不到，所以这里退一步做源码级断言 ——
     它能挡住「有人把这一行删掉」，而那正是这个修复最可能被回退的方式。 */
  const backToListBody = (appSrc.match(/function backToList[\s\S]*?\n\}/) || [])[0] || "";
  check("能定位到 backToList 的实现", backToListBody.length > 0, "");
  check("backToList 会清空 activeId（否则手机端返回列表后不计未读、不提示）",
    /activeId\s*=\s*null/.test(backToListBody),
    /activeId\s*=\s*null/.test(backToListBody) ? "" : "没找到 activeId = null");
  /* 两边要配套：判定「是否正在查看」用的仍然是 activeId，
     否则清了 activeId 也白搭（或反过来，判定换了变量而这里没跟上）。 */
  check("新消息的「是否正在查看」判定依赖 activeId",
    /const activelyViewing\s*=\s*key === activeId/.test(appSrc), "");

  /* —— 锁背景滚动时不能误伤可滚动容器 ——
     抽屉打开会把 body 设成 overflow:hidden，而全局 touchmove 处理器
     原本是**无条件** preventDefault 的 —— 于是抽屉**内部**的滚动也被禁了。
     会话详情面板的内容比屏幕高（390×844 下实测 1204 > 844），
     症状就是用户报的「点开『...』后无法滑动面板」。

     断言要点：处理器里必须存在「触摸点是否落在可滚动容器内」的判断，
     不能是一句裸的 preventDefault。 */
  const touchmoveBody = (appSrc.match(/document\.addEventListener\("touchmove"[\s\S]*?\}, \{ passive: false \}\);/) || [])[0] || "";
  check("能定位到全局 touchmove 处理器", touchmoveBody.length > 0, "");
  check("锁背景滚动时不会误伤可滚动容器（否则详情面板滚不动）",
    /overflowY/.test(touchmoveBody) && /scrollHeight\s*>\s*[A-Za-z]+\.clientHeight/.test(touchmoveBody),
    /overflowY/.test(touchmoveBody) ? "" : "处理器里没有「可滚动容器」判断，是一刀切拦截");
  check("背景滚动仍然会被拦住（原本的意图不能丢）",
    /e\.preventDefault\(\)/.test(touchmoveBody), "");

  /* —— 会话列表的菜单在触屏上也要能打开 ——
     它原来**只绑了 contextmenu（右键）**，而手机浏览器长按 <button> 基本不触发它，
     于是「清空聊天记录」「删除会话」在手机端根本点不到 —— 又一处「电脑端有、手机端没有」。
     断言：绑定里必须同时有 touchstart 和长按定时器。 */
  const friendBinding = (appSrc.match(/querySelectorAll\("\[data-friend\]"\)[\s\S]*?\n  \}\);/) || [])[0] || "";
  check("能定位到会话列表的监听绑定", friendBinding.length > 0, "");
  check("会话列表支持长按打开菜单（否则手机端点不到「删除会话」）",
    /addEventListener\("touchstart"/.test(friendBinding) && /setTimeout\(/.test(friendBinding),
    /addEventListener\("touchstart"/.test(friendBinding) ? "" : "只有 contextmenu，触屏打不开");

  /* —— 手机端通话入口的位置（#5）——
     用户报「手机端『电话』『视频』按钮把会话标题挤掉了」。
     修法是：手机端隐藏聊天窗口顶部那两个按钮，把它们移进输入框旁的「+」面板。
     两头都要验 —— 只验「隐藏」会漏掉「进了面板」，
     只验「进了面板」会漏掉「顶部还留着」（那就变成两处重复入口）。 */
  console.log("\n6. 手机端通话按钮移入「+」面板（#5）");
  {
    const html = htmlSrc;
    const css = cssSrc;
    const app = appSrc;
    /* ① 顶部两个通话按钮必须带显式类名 —— 没有类名就只能靠结构选择器，
       而那种写法很容易误伤别的 .icon-button 按钮。 */
    check("顶部通话按钮带 header-call-btn 类",
      (html.match(/class="icon-button header-call-btn"/g) || []).length >= 2,
      `找到 ${(html.match(/header-call-btn/g) || []).length} 处`);
    /* ② 窄屏下必须被隐藏 */
    const mq = (css.match(/@media \(max-width: 720px\)[\s\S]*?\n\}/g) || []).join("\n");
    check("窄屏下顶部通话按钮被隐藏",
      /\.header-actions \.header-call-btn\s*\{[^}]*display:\s*none/.test(css),
      /header-call-btn/.test(css) ? "" : "CSS 里没有针对它的隐藏规则 —— 手机上还是会挤掉标题");
    void mq;

    /* ③ 「+」面板里必须有这两项，且标记为 mobileOnly */
    check("COMPOSER_ACTIONS 含语音通话且 mobileOnly",
      /\{\s*id:\s*"call-audio"[\s\S]{0,200}?mobileOnly:\s*true/.test(app));
    check("COMPOSER_ACTIONS 含视频通话且 mobileOnly",
      /\{\s*id:\s*"call-video"[\s\S]{0,200}?mobileOnly:\s*true/.test(app));
    /* ④ 桌面端不能跟着一起藏 —— 用户明确说过「电脑端不用动」 */
    check("桌面端顶部通话按钮仍可见（隐藏规则只在窄屏媒体查询里）",
      !/^\s*\.header-actions \.header-call-btn\s*\{/m.test(css.split("@media (max-width: 720px)")[0]),
      "隐藏规则跑到媒体查询外面了 —— 电脑端也会没");
    /* ⑤ ⚠️ 过滤与渲染必须用同一份依据。
       只按 mobileOnly 过滤、渲染时拿全量数组 → 手机上面板里多出一格空白，
       或者更糟：下标错位导致「点 A 执行了 B」。
       这类「两份依据」的坑本项目踩过（见 PITFALLS A6）。 */
    check("过滤与渲染共用同一个 visible 数组（不按下标对齐）",
      /const visible = COMPOSER_ACTIONS\.filter\([\s\S]{0,200}?visible\.map\(/.test(app),
      "过滤和渲染用了两份不同的数据 —— 下标会错位");
    /* ⑥ ⚠️ 不能再造第二个「是否窄屏」的判断函数。
       项目已有 isMobileView()，2026-09-21 我新加过 isMobileViewport() 做同一件事，
       两个函数判同一个断点 → CSS 断点一改就会错位（且不报错）。 */
    check("没有重复的「是否窄屏」判断函数（只用 isMobileView）",
      !/function isMobileViewport\s*\(/.test(app),
      "又出现了一个独立的窄屏判断 —— 断点改一处就会与既有逻辑不一致");
    check("isMobileView 用的是既有断点常量",
      /isMobileView = \(\) => window\.innerWidth <= MOBILE_BREAKPOINT/.test(app));
  }

  console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e.message, "\n", e.stack);
  process.exit(1);
});

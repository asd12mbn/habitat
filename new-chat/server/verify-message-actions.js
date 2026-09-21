/**
 * 消息操作验证（引用 / 撤回 / 图片保存 / 转发）
 *
 * 为什么单独一个套件：
 *   这四项能力全靠 `data-*` 属性 + 事件委托接线，任何一处拼写不一致
 *   （例如模板里写 data-reply-message、处理器里读 dataset.reply）
 *   都会表现为「按钮点了没反应」，而控制台干干净净 —— 正是最难查的一类。
 *   所以这里逐个把「渲染出的属性」与「处理器读取的键」对上。
 *
 * 这个脚本不联网。BASE_URL 只作为 jsdom 的 document URL。
 * 用法：node verify-message-actions.js
 */

const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const PUBLIC_DIR = path.join(__dirname, "public");
const BASE_URL = process.env.BASE || "http://localhost:3101"; // port-check: fixture

let passed = 0;
let failed = 0;
const errors = [];

function check(label, ok, detail = "") {
  if (ok) { passed += 1; console.log(`   ✓ ${label}${detail ? `  ${detail}` : ""}`); }
  else { failed += 1; console.log(`   ✗ ${label}${detail ? `  ${detail}` : ""}`); }
}

/**
 * 取出 app.js 里某个函数的源码文本（花括号配平，不用正则硬啃）。
 * 用花括号计数而不是 `\n}` 匹配，是因为本项目的函数体里
 * 大量出现多行模板字符串与多行注释，简单正则一遇到就截断。
 */
function extractFunction(source, name) {
  const patterns = [
    new RegExp(`(?:^|\\n)(?:async\\s+)?function\\s+${name}\\s*\\(`),
    new RegExp(`(?:^|\\n)const\\s+${name}\\s*=\\s*(?:async\\s*)?\\(`),
    /* 箭头函数无参数形式：const foo = () => ... 已在上一行覆盖；
       这里再兜住 const foo = async () => ... 与 const foo = () => {
       两种写法。注意绝对不要用「到行尾」当结束条件 ——
       本项目的函数体里满是多行模板字符串，行尾截断会得到半个函数。 */
    new RegExp(`(?:^|\\n)const\\s+${name}\\s*=\\s*(?:async\\s*)?\\([^)]*\\)\\s*=>`),
  ];
  let start = -1;
  for (const p of patterns) {
    const m = p.exec(source);
    if (m) { start = m.index + (source[m.index] === "\n" ? 1 : 0); break; }
  }
  if (start === -1) return null;

  /* 箭头函数可能没有花括号（单表达式体），此时到行尾即结束 */
  const arrowIdx = source.indexOf("=>", start);
  const openBrace = source.indexOf("{", start);
  const lineEnd = source.indexOf("\n", start);
  if (arrowIdx !== -1 && (openBrace === -1 || arrowIdx < openBrace) && (lineEnd === -1 || arrowIdx < lineEnd)) {
    return source.slice(start, lineEnd === -1 ? source.length : lineEnd);
  }

  const open = openBrace;
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    // 跳过字符串与注释，避免其中的花括号干扰计数
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") { i += 2; continue; }
        if (source[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") { while (i < source.length && source[i] !== "\n") i += 1; continue; }
    if (ch === "/" && source[i + 1] === "*") { i = source.indexOf("*/", i + 2); if (i === -1) break; i += 1; continue; }
    if (ch === "{") depth += 1;
    else if (ch === "}") { depth -= 1; if (depth === 0) return source.slice(start, i + 1); }
  }
  return source.slice(start);
}

(async () => {
  console.log("\n═══ 消息操作验证（引用 / 撤回 / 保存 / 转发）═══\n");

  const html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
  const appSource = fs.readFileSync(path.join(PUBLIC_DIR, "app.js"), "utf8");
  const relaySource = fs.readFileSync(path.join(PUBLIC_DIR, "relay-client.js"), "utf8");
  const styles = fs.readFileSync(path.join(PUBLIC_DIR, "styles.css"), "utf8");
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

  console.log("1. 脚本解析");
  for (const file of ["relay-client.js", "app.js"]) {
    const code = fs.readFileSync(path.join(PUBLIC_DIR, file), "utf8");
    try {
      new window.Function(code).call(window);
      check(`${file} 解析并执行成功`, true);
    } catch (e) {
      check(`${file} 解析并执行成功`, false, e.message);
    }
  }

  await new Promise((r) => setTimeout(r, 300));
  window.document.dispatchEvent(new window.Event("DOMContentLoaded", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 600));

  const doc = window.document;

  console.log("\n2. 引用的「渲染属性 ↔ 处理器键名」对账");
  /* 模板里渲染出的 data-* 名字，必须与处理器读的 dataset 键一一对应。
     驼峰 ↔ 连字符的转换是最容易出错的地方：
     data-reply-message  → dataset.replyMessage
     写成 dataset.replyMessage 是对的，写成 dataset.replyMessageId 就全废。

     ⚠️⚠️ 判定前必须**先把注释剥掉**。
     这里历史上有过一个很隐蔽的假绿：断言用 `appSource.includes(attr)`
     扫整份源码，而**注释里**恰好写着「而不是复用 data-recall-message 等」——
     于是「模板有没有渲染这个属性」永远为真，即使渲染层早就删干净了。
     结果就是：删掉渲染后处理器仍然留着死分支，**两边都察觉不到**。
     这类「注释里的字被当成代码命中」的坑本项目踩过不止一次（见 PITFALLS E34）。
     ⚠️ 剥注释放在**读取源码之后、判定之前**，别去动上面那些按源码行号
     做定位的断言（extractFunction 等），否则会把它们的位置算乱。 */
  const stripComments = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");   // 前面排除冒号，别误伤 https://
  const appCode = stripComments(appSource);
  const htmlCode = stripComments(html);

  /* 下面这四条属性在 2026-09-21 随「长按/右键菜单」(#6) 一起从渲染层移除，
     对应的处理器分支也已删除（改成 data-mm-action 一条通路）。
     所以**不再要求**它们「模板 ↔ 处理器」成对存在 —— 要求成对反而会
     逼着人把死代码加回来。这里改为核对它们确实已经不存在。 */
  for (const [attr, key, label] of [
    ["data-reply-message", "replyMessage", "引用"],
    ["data-recall-message", "recallMessage", "撤回"],
    ["data-forward-message", "forwardMessage", "转发"],
    ["data-delete-message", "deleteMessage", "删除"],
  ]) {
    const rendered = appCode.includes(attr);
    check(`旧操作条属性 ${attr}（${label}）已彻底移除`,
      !rendered, rendered ? "渲染层还在输出它 —— 应该是漏删的死分支" : "");
    void key;
  }

  const pairs = [
    ["data-save-media", "saveMedia", "保存图片"],
    ["data-jump-to", "jumpTo", "引用跳转"],
    ["data-forward-to", "forwardTo", "转发目标"],
    ["data-cancel-reply", "cancelReply", "取消引用"],
    /* 这个按钮在 HTML 里一直存在，但委托里漏了分支 —— 点关闭毫无反应，
       只能靠点遮罩或 Esc；手机上遮罩几乎点不到，等于关不掉。 */
    ["data-action=\"close-preview\"", 'action === "close-preview"', "关闭预览"],
  ];
  for (const [attr, key, label] of pairs) {
    const rendered = appCode.includes(attr) || htmlCode.includes(attr);
    const handled = appCode.includes(key);
    check(`${label}：${attr} ↔ dataset.${key}`, rendered && handled,
      rendered ? (handled ? "" : "模板有、处理器缺") : "模板未渲染");
  }

  /* 「有分支」不等于「分支真的会关闭」—— 再验一次它确实调用了 closePreview */
  check("关闭预览分支确实调用了 closePreview()",
    /action === "close-preview"\s*\)\s*closePreview\(\)/.test(appSource), "");

  console.log("\n3. 关键函数已定义");
  for (const fn of ["startReply", "clearReply", "renderQuotePreview", "saveMediaToDevice", "openForwardPicker", "forwardTo", "closeForwardPicker"]) {
    const body = extractFunction(appSource, fn);
    check(`${fn}() 存在`, !!body, body ? `${body.split("\n").length} 行` : "未找到");
  }

  console.log("\n4. 引用预览条容器");
  check("#quote-preview 存在于 index.html", !!doc.querySelector("#quote-preview"));
  const bar = doc.querySelector("#quote-preview");
  check("引用预览条默认隐藏", !!bar && !bar.classList.contains("is-visible") && bar.innerHTML === "");
  /* 它必须在 .composer 内部、textarea 之前 —— 放到 footer 外面会飘到别处 */
  check("引用预览条位于输入框上方", !!bar && bar.nextElementSibling?.id === "message-input",
    bar?.nextElementSibling?.id || "顺序不对");

  console.log("\n5. 引用态行为（直接驱动真实函数）");
  const bodyOf = (fn) => extractFunction(appSource, fn);
  /* 把 startReply / clearReply / renderQuotePreview 三个**真实函数**注入，
     配合最小的 friends / activeId / truncateText 依赖，验证状态机。
     注意注入顺序：`window.__t` 必须在注入代码**求值之前**就位 ——
     注入体第一行就读取 window.__t.friends，晚一步就是 undefined。 */
  try {
    window.__t = {
      friends: [{ id: "bob", name: "鲍勃" }],
      truncateText: (t, m) => (String(t).length > m ? `${String(t).slice(0, m)}…` : String(t)),
      $: (sel) => doc.querySelector(sel),
      showToast: () => {},
    };

    const injected = [
      "var friends = window.__t.friends;",
      "var activeId = 'bob';",
      "var MEDIA_LABEL = { image: '图片', video: '视频', audio: '音频' };",
      "var truncateText = window.__t.truncateText;",
      "var $ = window.__t.$;",
      "var showToast = window.__t.showToast;",
      "let pendingQuote = null;",
      "function escapeHtml(v){ return String(v).replace(/[&<>\"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#039;'}[c])); }",
      /* renderQuotePreview 里会调 hydrateIcons 给「取消引用」的 × 补 svg。
         这里只注入三个函数的片段，图标系统不在场，给个桩即可 ——
         图标接线本身由下面那条源码级断言守着。 */
      "function hydrateIcons(){}",
      bodyOf("startReply"),
      bodyOf("clearReply"),
      bodyOf("renderQuotePreview"),
      "window.__test = { startReply, clearReply, renderQuotePreview, getPending: () => pendingQuote };",
    ].join("\n");

    new window.Function("window", "document", injected)(window, doc);

    const api = window.__test;
    api.startReply({ id: "m1", from: "them", text: "这是一条要被引用的消息" });
    check("startReply 后进入引用态", !!api.getPending(), JSON.stringify(api.getPending()));
    check("引用摘要记录了原消息 id", api.getPending()?.id === "m1");
    check("引用摘要记录了发送者名", api.getPending()?.name === "鲍勃", api.getPending()?.name);
    check("预览条显示出来", doc.querySelector("#quote-preview")?.classList.contains("is-visible"));
    check("预览条渲染了摘要文本", (doc.querySelector("#quote-preview")?.textContent || "").includes("这是一条要被引用的消息"));
    check("预览条带取消按钮", !!doc.querySelector("[data-cancel-reply]"));

    /* 取消按钮里的 × 是靠 hydrateIcons 补 svg 的 —— 而预览条是整段 innerHTML
       重建的，新塞进去的 <span class="icon"> 里没有 svg。
       漏掉这一句，按钮就是个 20×20 的透明方块：在、能点、但看不见，
       用户只会觉得「引用之后取消不掉」。这里从源码层面钉住它。 */
    {
      const fnBody = extractFunction(appSource, "renderQuotePreview") || "";
      check("renderQuotePreview 会给取消按钮补图标（否则 × 看不见）",
        /hydrateIcons\s*\(/.test(fnBody),
        /hydrateIcons\s*\(/.test(fnBody) ? "" : "renderQuotePreview 里没有 hydrateIcons 调用");
    }

    api.clearReply();
    check("clearReply 后退出引用态", api.getPending() === null);
    check("预览条重新隐藏", !doc.querySelector("#quote-preview")?.classList.contains("is-visible"));
    check("预览条内容被清空", doc.querySelector("#quote-preview")?.innerHTML === "");

    /* 已撤回的消息不能引用 —— 否则引用块会指着一个空文本 */
    api.startReply({ id: "m2", from: "them", text: "x", recalled: true });
    check("已撤回的消息拒绝引用", api.getPending() === null);

    /* 超长文本必须截断，否则引用块会把气泡撑破 */
    api.startReply({ id: "m3", from: "them", text: "长".repeat(200) });
    check("超长引用被截断到 60 字以内", (api.getPending()?.text || "").length <= 61,
      `长度 ${(api.getPending()?.text || "").length}`);
    api.clearReply();
  } catch (e) {
    check("引用态行为驱动", false, e.message);
  }

  console.log("\n6. 长文本截断（防止引用块撑破气泡）");
  {
    const fn = extractFunction(appSource, "truncateText");
    const tw = new window.Function(`${fn}; return truncateText;`)();
    check("超长文本被截断并加省略号", tw("あ".repeat(100), 20).endsWith("…") && tw("あ".repeat(100), 20).length === 21,
      `长度 ${tw("あ".repeat(100), 20).length}`);
    check("短文本原样返回", tw("短消息", 20) === "短消息");
    check("空白被压成单个空格", tw("a \n\t b", 20) === "a b", JSON.stringify(tw("a \n\t b", 20)));
  }

  console.log("\n7. 消息 id 生成（引用 / 撤回的定位基础）");
  {
    const fn = extractFunction(appSource, "newMessageId");
    const gen = new window.Function(`${fn}; return newMessageId;`)();
    const ids = new Set();
    for (let i = 0; i < 200; i += 1) ids.add(gen());
    check("200 次生成无重复", ids.size === 200, `${ids.size}/200`);
    const sample = gen();
    check("id 带 m 前缀（便于与索引区分）", sample.startsWith("m"), sample);
  }

  console.log("\n8. 撤回的接收侧接线");
  check("relay-client 注册了 recall 处理器槽位", relaySource.includes("recall: []"));
  check("relay-client 暴露 onRecall()", relaySource.includes("onRecall(fn)"));
  check("relay-client 分发 recall 事件", relaySource.includes('case "recall"'));
  check("app.js 订阅了 onRecall", appSource.includes("relay.onRecall("));
  /* 撤回必须按消息 id 定位，而不是按索引 —— 索引会随删除而漂移。
     且必须同时匹配 remoteId：撤回信令带的是**发送端**的 id，
     接收端记录里它存在 remoteId 上 —— 只按 m.id 找永远落空，
     表现为「撤回只在发送方一侧生效」（2026-09 修过的真 bug）。 */
  check("接收侧按 message.id 或 remoteId 匹配",
    /conv\.messages\.find\(\(m\) => m\.id === id \|\| m\.remoteId === id\)/.test(appSource));

  console.log("\n9. 撤回 / 引用对已撤回消息的处理");
  check("撤回后清掉文本", /message\.recalled = true;\s*\n\s*delete message\.text;/.test(appSource));
  check("撤回后清掉引用块", /delete message\.quote;/.test(appSource));
  check("已撤回渲染为占位气泡", appSource.includes("is-recalled"));
  check("撤回只对自己发出的消息开放", appSource.includes('message.from !== "me"') && appSource.includes("只能撤回自己发送的消息"));

  console.log("\n10. 图片保存");
  {
    const fn = extractFunction(appSource, "saveMediaToDevice");
    check("saveMediaToDevice() 存在", !!fn);
    check("用 <a download> 触发下载", fn?.includes("anchor.download") && fn?.includes("anchor.click()"));
    check("缺少 src 时给出提示而非静默失败", fn?.includes("已失效"));
    /* 媒体对象的字段是 src（objectURL），不是 url —— 读错字段会永远进不了下载分支 */
    check("读取的是 media.src（不是 media.url）", fn?.includes("media?.src") && !fn?.includes("media?.url"));
  }
  check("保存按钮只在图片消息上出现", /message\.media\.type === "image"[\s\S]{0,80}data-save-media/.test(appSource));
  check("保存点击阻止冒泡（否则同时打开预览）", /data-save-media[\s\S]{0,220}event\.stopPropagation\(\)/.test(appSource));

  console.log("\n11. 转发");
  check("转发面板容器存在", !!doc.querySelector("#forward-backdrop"));
  check("转发列表容器存在", !!doc.querySelector("#forward-list"));
  {
    const fn = extractFunction(appSource, "forwardTo");
    /* 转发必须重新生成 id，否则与原消息 id 碰撞会让引用 / 撤回定位错 */
    check("转发重新生成消息 id", fn?.includes("newMessageId()"));
    check("转发把 from 改成 me", /from:\s*"me"/.test(fn || ""));
    /* 转发不继承原消息的 quote，否则会形成链式引用 */
    check("转发不继承 quote", !/quote:/.test(fn || ""));
  }
  check("转发目标排除当前会话", appSource.includes("f.id !== activeId"));
  {
    /* 用真实函数体判断，别用固定长度的字符窗口 ——
       forwardTo 里 await persistConversations() 一行就能把窗口撑爆，
       这样写出来的断言会随无关的格式化改动而误报。 */
    const fn = extractFunction(appSource, "forwardTo");
    check("选中目标后关闭面板", fn?.includes("closeForwardPicker()"));
  }

  console.log("\n12. 切换会话清空引用态");
  {
    const fn = extractFunction(appSource, "selectFriend");
    check("selectFriend 里调用了 clearReply()", fn?.includes("clearReply()"),
      "否则会把 A 的引用发给 B");
  }

  console.log("\n13. 样式");
  for (const cls of [".msg-actions", ".msg-action", ".message-quote", ".media-save", ".quote-preview", ".forward-modal", ".forward-item"]) {
    check(`${cls} 样式已定义`, styles.includes(`${cls} `) || styles.includes(`${cls}{`) || styles.includes(`${cls},`));
  }
  check("操作条已不再常显（改为长按/右键菜单后版面才干净）", /\.msg-actions\s*\{[^}]*display:\s*none/.test(styles));
  /* ⚠️ 这两条是 2026-09-21 改版后重写的。原先验的是「hover 出现 / 触屏常显」，
     而现在操作条整体退出了聊天版面（#6：不再贴在每条气泡旁边），
     交互改由 .message-menu 浮层承担 —— 断言必须跟着行为走，
     否则这几条会永远红着，把真正的新回归盖过去。 */
  check("键盘可达兜底仍在（focus-within 时操作条可见）",
    /\.message-row:focus-within \.msg-actions\s*\{[^}]*display:\s*flex/.test(styles));
  check("消息操作菜单浮层样式已定义", /\.message-menu\s*\{/.test(styles));
  check("菜单项样式已定义", /\.message-menu-item\s*\{/.test(styles));
  check("菜单项危险态样式已定义", /\.message-menu-item\.is-danger\s*\{/.test(styles));
  check("长按中的气泡有按压反馈", /\.message-row\.is-pressing\s+\.message-bubble/.test(styles));
  /* 长按气泡时不能被浏览器抢去选词 / 弹系统菜单，否则我们的浮层会被盖住 */
  check("气泡禁用了系统长按菜单（-webkit-touch-callout: none）",
    /\.message-bubble\s*\{[^}]*-webkit-touch-callout:\s*none/.test(styles));
  /* 但正文要能选中复制 —— 引用一段话是常见需求，别一刀切禁掉 */
  check("消息正文仍可选中复制",
    /\.message-text[^{]*\{[^}]*user-select:\s*text/.test(styles));
  check("撤回跳转高亮动画已定义", styles.includes("flashTarget"));
  check("已撤回气泡为虚线样式", /\.is-recalled[\s\S]{0,120}border-style:\s*dashed|\.message-row\.is-recalled \.message-bubble[\s\S]{0,120}dashed/.test(styles));

  console.log("\n14. 新增图标");
  for (const icon of ["reply", "share", "undo", "download", "close"]) {
    check(`icon-${icon} 已定义`, new RegExp(`\\n\\s*${icon}:\\s*'`).test(appSource));
  }

  console.log("\n14b. 长按/右键消息菜单（#6 新增，原先无任何覆盖）");
  {
    const openFn = extractFunction(appSource, "openMessageMenu");
    const hideFn = extractFunction(appSource, "hideMessageMenu");
    const nodeFn = extractFunction(appSource, "messageMenuNode");
    const runFn = extractFunction(appSource, "runMessageAction");
    const recallFn = extractFunction(appSource, "recallMessage");
    check("openMessageMenu() 已定义", !!openFn);
    check("hideMessageMenu() 已定义", !!hideFn);
    check("messageMenuNode() 已定义", !!nodeFn);
    check("runMessageAction() 已定义", !!runFn);
    /* ⚠️ 菜单项必须走**自己的** data-mm-action 属性。
       复用 data-recall-message / data-delete-message 会和聊天区那套委托
       撞车（见 PITFALLS A4：两个菜单共用同一属性 → 互相吞事件且不报错）。 */
    check("菜单项用自己的 data-mm-action（不与聊天区委托串味）",
      /data-mm-action/.test(nodeFn || "") && !/data-recall-message|data-delete-message/.test(nodeFn || ""));
    /* 菜单点选后必须立刻收起，否则浮层会赖在屏幕上。
       ⚠️ 收起写在**菜单自己的 click 处理器**里（messageMenuNode），
       而不是 runMessageAction 里 —— 后者是纯动作执行器，
       不该顺带管界面。断言要落在真正干活的那一处。 */
    check("点选菜单项后收起浮层",
      /addEventListener\(\s*"click"[\s\S]{0,400}hideMessageMenu\(\)/.test(nodeFn || ""));
    /* 菜单里的点击不能冒泡到 document 的「点空白处收起」监听上 ——
       冒泡过去会先被那只手收起，再执行动作，手机上会表现为「点一下没反应」。 */
    check("菜单项点击阻止冒泡", /stopPropagation\(\)/.test(nodeFn || ""));
    /* 引用/转发/撤回/删除四项都要挂上 */
    for (const act of ["reply", "forward", "recall", "delete"]) {
      check(`菜单含「${act}」动作`, new RegExp(`"${act}"`).test(openFn || ""));
    }
    /* 长按与右键两条路都要接到 openMessageMenu 上 */
    const lp = appSource.slice(appSource.indexOf("const LONG_PRESS_MS"), appSource.indexOf("const LONG_PRESS_MS") + 4200);
    check("长按计时器已实现（LONG_PRESS_MS）", /LONG_PRESS_MS\s*=\s*\d+/.test(appSource));
    check("touchstart 启动长按计时", /addEventListener\(\s*"touchstart"[\s\S]{0,1400}openMessageMenu/.test(lp));
    check("touchmove 位移过大时取消长按（否则滑动翻记录会误弹）",
      /addEventListener\(\s*"touchmove"[\s\S]{0,900}cancelLongPress/.test(lp));
    check("touchend / touchcancel 都会取消长按", (lp.match(/addEventListener\(\s*"touch(?:end|cancel)"\s*,\s*cancelLongPress/g) || []).length >= 2);
    /* ⚠️ 桌面右键必须 preventDefault —— 不拦的话会先弹浏览器自己的菜单 */
    check("右键（contextmenu）走 preventDefault + openMessageMenu",
      /addEventListener\(\s*"contextmenu"[\s\S]{0,300}preventDefault[\s\S]{0,300}openMessageMenu/.test(appSource));
    /* 长按中要能真的取消（按位移/抬手），且要清掉按压态类名 */
    check("cancelLongPress 会清掉按压态", /is-pressing/.test(extractFunction(appSource, "cancelLongPress") || appSource));

    /* 撤回：自己撤回后必须**把浮层里所有内容形态一并抹掉**。
       只删 text/quote 的话，图片、文件、语音还会明晃晃留在气泡里（#4 的尾巴）。 */
    check("recallMessage 会清掉文本与引用", /delete\s+message\.(text|quote)/.test(recallFn || ""));
    check("recallMessage 会清掉附件/媒体", /delete\s+message\.(file|media)/.test(recallFn || ""));
    check("recallMessage 会清掉语音", /delete\s+message\.voice/.test(recallFn || ""),
      "只删 text 会导致撤回后语音条仍在，对方看得见");
    check("recallMessage 拒绝撤回别人的消息", /只能撤回自己发送的消息/.test(recallFn || ""));
    /* 撤回要同步给对端 —— 否则又是「只有自己撤回」(#4 的原症状) */
    check("recallMessage 会发 recall 信令给对端",
      /sendSignal\(\s*"recall"/.test(recallFn || ""));
    /* ⚠️ 撤回后要落本机存储，否则刷新一次撤回就"复活"了 */
    check("recallMessage 会持久化", /persistConversations\(\)/.test(recallFn || ""));
  }

  console.log("\n14c. 键盘可达性（#6 删掉操作条后必须补回来的入口）");
  {
    /* 长按 / 右键对纯键盘用户完全不可达。删掉贴在气泡边的操作条之后，
       他们没有任何办法碰到引用/转发/撤回/删除 —— 属于「修好一个弄坏一个」。
       所以必须有：消息行可聚焦 + 回车/空格开菜单。 */
    check("消息行带 tabindex（Tab 能选中）",
      /data-msg-id="\$\{msgId\}"[\s\S]{0,80}tabindex="0"/.test(appSource),
      "没有 tabindex 的话键盘用户根本聚焦不到任何一条消息");
    /* ⚠️ 已撤回的消息不该给 tabindex —— 它没有任何可执行操作，
       能 Tab 到只是噪声（而且 openMessageMenu 对 recalled 直接 return，
       聚焦上去回车没反应，反而像是坏了）。 */
    check("已撤回的消息不参与 Tab（没有可执行操作）",
      /message\.recalled \? "" : ' tabindex="0"/.test(appSource));
    check("回车 / 空格会打开消息菜单",
      /addEventListener\(\s*"keydown"[\s\S]{0,600}messageRowFrom[\s\S]{0,600}openMessageMenu/.test(appSource));
    /* 空格默认会滚动页面，必须拦掉，否则焦点动了页面也跳了 */
    check("键盘开菜单时阻止空格滚动页面",
      /addEventListener\(\s*"keydown"[\s\S]{0,700}preventDefault/.test(appSource));
    /* 消息行声明了 role=button + aria-haspopup，读屏用户才知道回车能开菜单 */
    check("消息行声明了 role/aria-haspopup（读屏可感知）",
      /role="button" aria-haspopup="menu"/.test(appSource));
  }

  console.log("\n15. 运行时错误");
  const realErrors = errors.filter((e) => !/Could not load|Not implemented|css|ECONNREFUSED|fetch/i.test(e));
  check("无脚本运行时错误", realErrors.length === 0, realErrors.slice(0, 3).join(" | ") || "无");

  console.log(`\n═══ 消息操作验证完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  window.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error("验证异常:", e);
  process.exit(1);
});

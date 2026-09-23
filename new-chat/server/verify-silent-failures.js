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
const relaySrv = stripJs(read("src/relay.js"));
/* 路由层（/api/me/avatar 在这里，广播的**调用方**也在这里）。
   ⚠️ 只看 src/relay.js 会漏掉「实现了但没人调用」这一类 —— 正是静默失效。 */
const serverSrv = stripJs(read("server.js"));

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
     这里不硬性限制数量（历史包袱），而是钉住基线 —— 新增一个必须知道后果。
     基线 3 → 4（2026-09）：新增的第 4 个是「+」面板的点外收起 —— 它必须独立存在，
     因为两个旧委托对没有 data-action 的点击都会提前 return，收不到「点空白」。
     它只做 hideAttachPanel 一件事、无状态、不与其他分支冲突。 */
  const delegates = (app.match(/document\.addEventListener\(\s*["']click["']/g) || []).length;
  check("document 级 click 委托数量没有悄悄变多（基线 4）", delegates <= 4, `实际 ${delegates}`);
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

/* ── 7. 死 data-* 属性 ── */
console.log("\n7. data-* 属性（声明了没人读 / 读了没人声明 / 写了没人认）");
{
  const dash = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

  /* 声明方 = HTML 里的写法 + JS 模板字符串里拼出来的属性。
     后者最容易漏：`data-preview-no-file` 只在模板里出现过一次，
     既没有等号、也不是选择器 —— 前三版扫描器全都看不见它。
     所以这里先把「选择器 / Attribute 调用 / dataset.x」从源码里挖掉，
     剩下的 data-* 一律算声明。 */
  const jsDeclSrc = stripJs(jsRaw)
    .replace(/\[\s*["']?data-[a-z][a-z0-9-]*/g, "")
    .replace(/(?:get|set|has|remove)Attribute\(\s*["']data-[a-z][a-z0-9-]*["']/g, "")
    /* ⚠️ `\??\.` 不能写成裸 `.`：产品代码里写的是 `img.dataset?.fb`
       （可选链，img 可能是 null）。少了这层，`dataset?.fb` 匹配不上，
       于是「读取方」被漏掉，data-fb 被误报成「声明了没人读」的死属性。
       —— 扫描器自身的正则缺口会把正确的代码报成 bug，这和漏报一样有害。 */
    .replace(/dataset\??\.[a-zA-Z][a-zA-Z0-9]*/g, "");
  const declared = new Set();
  for (const m of html.matchAll(/\bdata-([a-z][a-z0-9-]*)/g)) declared.add(m[1]);
  for (const m of jsDeclSrc.matchAll(/\bdata-([a-z][a-z0-9-]*)/g)) declared.add(m[1]);

  /* 读取方。两个坑：
     · dataset 有别名写法（const d = el.dataset; d.previewFileId），
       只认 dataset.xxx 字面量会把整组预览属性判成死代码；
     · dataset.x = v 是**写**不是读，得排掉，否则写而不读也被算成有人读。 */
  const reads = new Set();
  const addRead = (name) => { if (name) reads.add(dash(name)); };
  /* \b 不能省：没有它，dataset.filter === "all" 里的 \s*(?!\s*=) 会回溯，
     把捕获组吃掉一个字符变成 filte —— 报出一堆截断的假死分支。 */
  for (const m of js.matchAll(/dataset\??\.([a-zA-Z][a-zA-Z0-9]*)\b\s*(?!\s*=)/g)) addRead(m[1]);
  for (const m of js.matchAll(/\[data-([a-z][a-z0-9-]*)/g)) reads.add(m[1]);
  for (const m of js.matchAll(/getAttribute\(\s*["']data-([a-z][a-z0-9-]*)/g)) reads.add(m[1]);
  for (const m of js.matchAll(/hasAttribute\(\s*["']data-([a-z][a-z0-9-]*)/g)) reads.add(m[1]);
  /* ⚠️ 别名只在该声明**之后**才成立（声明前用它就是 TDZ）。
     不限定范围的话，一个单字母别名（曾经有个 `const d = el.dataset`）
     会和全文件里所有 `d.xxx` 撞名 —— 诊断代码里的 `d.state / d.types /
     d.turnCount / d.pair` 被当成 dataset 读取，报出四个根本不存在的
     死分支。这类假阳性比漏报还费时间：得逐个去源码里确认「明明没有啊」。
     所以记下声明位置，只扫它之后的部分。

     ⚠️ 同一个别名可以声明**多次**（不同函数作用域里各写一遍 `const d =
     el.dataset`，这在长文件里很常见）。这时位置要取**最早**那一处：
     取最新的会把它前面那一段的所有读取全判成「读不到」——
     于是被读的 data-* 属性被算成死属性，**漏报变成假红**（或反过来，
     死属性因为别处的同名别名被误判成活属性，那就成了漏报）。
     两种错都会让这条审计失去意义，而最早位置恰好是所有同类错误的超集：
     它只会放宽扫描范围，不会漏掉任何一处真实读取。 */
  const aliasAt = new Map();
  for (const m of js.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*\.dataset\s*;/g)) {
    if (!aliasAt.has(m[1])) aliasAt.set(m[1], m.index);
  }
  for (const [a, at] of aliasAt) {
    for (const m of js.matchAll(new RegExp(`\\b${a}\\.([a-zA-Z][a-zA-Z0-9]*)\\b\\s*(?!\\s*=)`, "g"))) {
      if (m.index > at) addRead(m[1]);
    }
  }
  for (const m of js.matchAll(/const\s*\{([^}]+)\}\s*=\s*[^;\n]*\.dataset/g)) {
    for (const part of m[1].split(",")) addRead(part.trim().replace(/[[\]"']/g, "").split(":").pop());
  }

  /* 写了但既没被 JS 读、CSS 也不认 = 白写（font 走的就是 CSS 这条） */
  const writes = new Set();
  for (const m of js.matchAll(/dataset\??\.([a-zA-Z][a-zA-Z0-9]*)\s*=/g)) writes.add(dash(m[1]));
  for (const m of js.matchAll(/setAttribute\(\s*["']data-([a-z][a-z0-9-]*)/g)) writes.add(m[1]);

  const deadControls = [...declared].filter((a) => !reads.has(a)).sort();
  check("没有「声明了但没人读」的 data-*（点了没反应）", deadControls.length === 0,
    deadControls.map((a) => `data-${a}`).join(", "));
  check("扫描器确实看见了模板里拼出来的属性（规则不是空跑）", declared.has("preview-no-file"), "");

  const deadBranches = [...reads].filter((a) => !declared.has(a)).sort();
  check("没有「读了但从没声明」的 data-*（分支永远进不去）", deadBranches.length === 0,
    deadBranches.map((a) => `data-${a}`).join(", "));

  /* 别名位置策略的自检 —— 上面那段「取最早一处声明」的逻辑必须真的成立。
     这不是空想的边界：长文件里 `const d = xxx.dataset` 写在多个函数里
     很正常，取最新位置会把前面那一段的读取全部漏掉，于是**被读的属性
     被算成死属性**（假红）或反过来漏掉真死属性。
     这里用一段构造代码验证「同名别名声明两次时两处读取都能扫到」。 */
  const probeJs = "const d = a.dataset; use(d.alphaRead);\n"
    + "function f() { const d = b.dataset; use(d.betaRead); }";
  const probeReads = new Set();
  {
    const at = new Map();
    for (const m of probeJs.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*\.dataset\s*;/g)) {
      if (!at.has(m[1])) at.set(m[1], m.index);
    }
    for (const [a, pos] of at) {
      for (const m of probeJs.matchAll(new RegExp(`\\b${a}\\.([a-zA-Z][a-zA-Z0-9]*)\\b\\s*(?!\\s*=)`, "g"))) {
        if (m.index > pos) probeReads.add(m[1]);
      }
    }
  }
  check("别名扫描：同名别名声明两次时，两处读取都算数（取最早位置）",
    probeReads.has("alphaRead") && probeReads.has("betaRead"),
    `只扫到 ${[...probeReads].join(", ") || "（空）"} —— 取最新位置会漏掉前一处`);

  const orphanWrites = [...writes].filter((a) => !reads.has(a)
    && !new RegExp(`\\[data-${a}[=\\]]`).test(css)).sort();
  check("没有「写了但 JS 不读、CSS 也不认」的 data-*", orphanWrites.length === 0,
    orphanWrites.map((a) => `data-${a}`).join(", "));
}

/* ── 8. 死样式 / 死函数 ── */
console.log("\n8. CSS 变量与函数（定义了没人用 / 用了没定义）");
{
  /* 定义不一定在行首：`.app-shell.is-ready { --info-col: 0px; }` 就写在同一行。
     先把 var(...) 挖掉再找 `--x:`，否则 var(--x, 0) 里的东西会混进来。 */
  const cssNoVar = css.replace(/var\(\s*--[a-z0-9-]+[^)]*\)/g, "");
  const varDefined = new Set([...cssNoVar.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  for (const m of js.matchAll(/setProperty\(\s*["'](--[a-z0-9-]+)/g)) varDefined.add(m[1]);
  for (const m of html.matchAll(/(--[a-z0-9-]+)\s*:/g)) varDefined.add(m[1]);
  const varUsed = new Set([...css.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((m) => m[1]));
  for (const m of js.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) varUsed.add(m[1]);

  const deadVars = [...varDefined].filter((v) => !varUsed.has(v)).sort();
  check("没有定义了却没人 var() 的 CSS 变量", deadVars.length === 0, deadVars.join(", "));
  /* var(--x) 找不到定义时，那一条声明直接失效而且不报错 —— 典型的静默失效 */
  const ghostVars = [...varUsed].filter((v) => !varDefined.has(v)).sort();
  check("没有 var() 了却没定义的 CSS 变量（该声明会静默失效）", ghostVars.length === 0, ghostVars.join(", "));
  check("CSS 变量扫描不是空跑", varDefined.size >= 20 && varUsed.size >= 20,
    `定义 ${varDefined.size} / 使用 ${varUsed.size}`);

  /* 死函数：定义了从没被调用。
     \b 对 $ 这类非单词字符是失效的（$() 会被误判成死函数），
     所以用「名字 + (」来数；再单独数一次裸名字，
     照顾「当引用传、不打括号」的用法（addEventListener("click", foo)）。 */
  const defs = new Set();
  for (const m of app.matchAll(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) defs.add(m[1]);
  for (const m of app.matchAll(/^\s*(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?[^=]*\)?\s*=>/gm)) defs.add(m[1]);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const deadFns = [...defs].filter((name) => {
    const e = esc(name);
    const calls = (js.match(new RegExp(`${e}\\s*\\(`, "g")) || []).length;
    const bare = (js.match(new RegExp(`\\b${e}\\b`, "g")) || []).length;
    const inHtml = new RegExp(`${e}\\s*\\(`).test(html) || new RegExp(`\\b${e}\\b`).test(html);
    return calls <= 1 && bare <= 1 && !inHtml;
  }).sort();
  check("app.js 里没有定义了却从没被调用的函数", deadFns.length === 0,
    deadFns.map((f) => `${f}()`).join(", "));
  check("死函数扫描不是空跑", defs.size >= 100, `${defs.size} 个定义`);
}

/* ── 9. 静默吞异常 ── */
console.log("\n9. catch 块不能在关键路径上什么都不做");
{
  /* 空 catch 是「不报错但功能失效」的直接机制。
     多数空 catch 是合理的（隐私模式 localStorage、关 socket 这类尽力而为的操作），
     但**关键路径**上吞掉异常就等于把故障藏起来。 */
  const catchAfter = (src, marker, span = 400) => {
    const i = src.indexOf(marker);
    if (i < 0) return null;
    const w = src.slice(i, i + span);
    const c = w.indexOf("catch");
    return c < 0 ? null : w.slice(c, c + 320);
  };

  /* 通话：setRemoteDescription 失败后 pc 常常停在 connecting 而不走 failed，
     于是失败提示永远没机会触发 —— 界面停在「正在接通…」，不报错也不超时。 */
  const srd = catchAfter(app, 'setRemoteDescription({ type: "answer"');
  check("通话应用应答失败时会收场（不是空 catch）",
    !!srd && /endCall\(/.test(srd) && /showToast\(/.test(srd),
    srd ? "" : "没找到对应的 catch");

  /* ICE：候选先于应答到达是常见且无害的，但已经设过 remoteDescription 还失败就是真问题 */
  const ice = catchAfter(app, "addIceCandidate(");
  check("addIceCandidate 的 catch 区分「候选先到」与真失败",
    !!ice && /remoteDescription/.test(ice), "");
  check("真失败时会留日志", !!ice && /console\.(warn|error)/.test(ice), "");

  /* 中继：丢一帧 presence/status，对端就看不到这次上下线 */
  const sendCatches = [...relaySrv.matchAll(/clientWs\.send\(payload\);\s*\}\s*catch[^{]*\{([\s\S]{0,220}?)\}/g)]
    .map((m) => m[1]);
  check("中继广播丢帧时会留痕（不是空 catch）",
    sendCatches.length >= 2 && sendCatches.every((b) => /console\.(warn|error)/.test(b)),
    `找到 ${sendCatches.length} 处`);

  const catchCount = (app.match(/\bcatch\s*(\([^)]*\))?\s*\{/g) || []).length;
  check("扫描不是空跑（确实扫到了大量 catch 块）", catchCount >= 30, `app.js ${catchCount} 处`);
}

/* ── 10. 信令 id 口径 ── */
console.log("\n10. relay 事件里 serverId 与本地 key 的映射");
{
  /* envelope.from 是对方的 **serverId**（服务端 UUID）；
     conversations / activeId 用的是本地 key（username）。
     两者混用就会「事件收到了、处理器也跑了，但永远不匹配」——
     onTyping 正是这么坏的：「对方正在输入」一次都没显示过，
     而 onRead / onRecall 因为老老实实做了映射就没事。 */
  const handlers = [];
  const starts = [...app.matchAll(/relay\.on[A-Za-z]+\(/g)].map((m) => m.index);
  starts.forEach((at, i) => {
    /* 窗口在**下一个订阅**处收尾。固定长度会跨到隔壁处理器身上，
       于是报错指到别人头上（onTyping 的问题被报成 onAck）。 */
    const end = i + 1 < starts.length ? starts[i + 1] : at + 700;
    handlers.push({ name: app.slice(at, end).match(/relay\.(on[A-Za-z]+)\(/)[1], body: app.slice(at, end) });
  });
  /* 只盯「拿事件来源直接比 activeId」这一种。
     不能一棍子打死所有与 activeId 的比较 —— onAck 的 `key === activeId`
     两边都是本地 key，是对的，误伤了会逼人把正确的代码改歪。 */
  const paramsOf = (body) => {
    const m = body.match(/relay\.on[A-Za-z]+\(\s*\(?([^)]*)\)?\s*=>/);
    return m ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
  };
  const risky = [];
  for (const h of handlers) {
    const params = paramsOf(h.body);
    const cmpRe = /([A-Za-z_$][\w$.]*)\s*(?:===|!==)\s*activeId|activeId\s*(?:===|!==)\s*([A-Za-z_$][\w$.]*)/g;
    let cm;
    while ((cm = cmpRe.exec(h.body))) {
      const operand = cm[1] || cm[2];
      if (operand === "envelope.from" || params.includes(operand)) risky.push(h);
    }
  }
  const unmapped = risky.filter((h) => !/serverId/.test(h.body)).map((h) => h.name);
  check("没有处理器拿事件来源（from）直接去比 activeId",
    unmapped.length === 0, unmapped.join(", "));
  check("扫描不是空跑（订阅数与映射样板都在）",
    handlers.length >= 15 && handlers.some((h) => /serverId/.test(h.body)),
    `${handlers.length} 个订阅，其中 ${risky.length} 个拿来源比 activeId`);
}

console.log("\n11. relay 订阅方法必须已登记（漏登记＝回调永远不触发）");
{
  /* ⚠️⚠️ 这一节是被真实事故逼出来的。
     relay-client 的 on() 会对未登记的事件名**当场报错并直接 return**：

         on(event, fn) {
           if (!this._handlers[event]) { console.error(...); return this; }
           this._handlers[event].push(fn);
         }

     所以「新增一个 onXxx(fn) 方法」必须**同时**在构造函数里登记
     `xxx: []`，还要在 _dispatch 里加 `case "..."`。三处缺任何一处：

       · 只加了 onXxx、没登记 → on() 打一行红字后返回，回调永不触发
       · 登记了但 _dispatch 没有 case → 事件到了什么都不做
       · 两处都有但没有 onXxx → app.js 调用时**直接 TypeError**

     最后一种是本轮真踩到的：app.js 里写了 `relay.onProfileUpdate(...)`，
     而 relay-client.js 里那个方法**根本不存在**（三处编辑里只有一处落盘）。
     后果远不止「头像不更新」—— connectRelay 是个长长的注册链，
     TypeError 从中间把链条打断，**后面所有事件的注册全部没执行**，
     于是「正在输入」「来电弹窗」「通话状态」一起失灵。

     判据用**三个集合两两比对**，任何一处缺失都能定位到具体名字。 */
  const rcRaw = read("public/relay-client.js");
  const rc = stripJs(rcRaw);

  /* ① 登记表 this._handlers = { ... } 里的键。
     ⚠️ 写法是**一行多个键**（`open: [], close: [], hello: []`）且**跨行折行**，
     所以不能拿 `^\s*name: \[\],?$` 去逐行匹配 —— 那样只能匹配到
     `reconnecting: [],` 和 `profileUpdate: [],` 这两个单独占行的，
     其余全部漏掉，把 20 个正确的登记报成「漏登记」。
     要先把 _handlers 的字面量区间抠出来，再在里面全局扫 `name: []`。 */
  const handlersBlock = rc.slice(
    rc.indexOf("this._handlers = {"),
    rc.indexOf("};", rc.indexOf("this._handlers = {")),
  );
  const registered = new Set(
    [...handlersBlock.matchAll(/([a-zA-Z][\w]*)\s*:\s*\[\s*\]/g)].map((m) => m[1]),
  );

  /* ② 公开的订阅方法。**事件名以方法体里的字符串为准**，不靠方法名反推：
     `onProfileUpdate(fn) { return this.on("profileUpdate", fn); }` ——
     靠 onXxx 名字首字母小写去猜，遇到 onKeyExchange → "keyExchange" 是对的，
     但那只是运气，真正的契约是方法里那个字符串字面量。
     （已知唯一的例外是 onKeyExchange，方法名与事件名都是 keyExchange，一致。） */
  const methodEvent = new Map();   // 方法名(onXxx) -> 事件名
  for (const m of rc.matchAll(/\b(on[A-Z][A-Za-z0-9]*)\(fn\)\s*\{\s*return this\.on\(\s*"([^"]+)"/g)) {
    methodEvent.set(m[1], m[2]);
  }
  const methods = new Set(methodEvent.values());

  /* ③ _dispatch 里每个 case 分发出去的目标事件名 */
  const dispatched = new Set(
    [...rc.matchAll(/case\s+"[a-z][a-z0-9-]*":\s*this\._emit\(\s*"([A-Za-z][\w]*)"/g)].map((m) => m[1]),
  );
  /* ④ app.js 里真正调用的订阅器 —— 调用一个不存在的方法会 TypeError */
  const calledInApp = new Set([...app.matchAll(/relay\.(on[A-Z][A-Za-z0-9]*)\(/g)].map((m) => m[1]));

  /* 漏登记：方法存在、事件名却没进 _handlers → on() 直接 return */
  const notRegistered = [...methods].filter((e) => !registered.has(e));
  /* 分发到未登记的事件名 → _emit 遍历空数组，静默无反应 */
  const dispatchedUnregistered = [...dispatched].filter((e) => !registered.has(e));
  /* 登记了、也分发了，却没有 onXxx → app.js 想订阅就得自己碰 _handlers（或调用不存在的方法） */
  const noMethod = [...dispatched].filter((e) => !methods.has(e));
  /* app.js 调了 relay-client 没有的方法 → TypeError，且会打断 connectRelay 的注册链 */
  const calledButMissing = [...calledInApp].filter((n) => !methodEvent.has(n));

  check("每个订阅方法的事件名都在 _handlers 里登记了", notRegistered.length === 0,
    notRegistered.length ? `漏登记：${notRegistered.join(", ")}（on() 会直接 return，回调永不触发）` : `${methods.size} 个事件`);
  check("_dispatch 分发的事件名都已登记", dispatchedUnregistered.length === 0,
    dispatchedUnregistered.length ? `分发到未登记：${dispatchedUnregistered.join(", ")}` : "");
  check("每个被分发的事件都有 onXxx 能触达", noMethod.length === 0,
    noMethod.length ? `只有 case 没有方法：${noMethod.join(", ")}` : "");
  check("app.js 调用的订阅器在 relay-client 里都存在（否则 TypeError 打断注册链）",
    calledButMissing.length === 0,
    calledButMissing.length ? `app.js 调了不存在的方法：${calledButMissing.join(", ")}` : "");
  /* 扫描器本身不能空跑 —— 阈值只是防「全都没匹配上」这种静默失效 */
  check("扫描不是空跑（登记表 / 方法 / 分发三边都扫到了东西）",
    registered.size >= 15 && methods.size >= 15 && dispatched.size >= 10,
    `登记 ${registered.size} / 方法 ${methods.size} / 分发 ${dispatched.size} / app 调用 ${calledInApp.size}`);
}

console.log("\n12. 头像：一个值两种语义 + 按账号隔离");
{
  /* ⚠️⚠️ 头像这个字段是「一个值，两种语义」，四个 bug 全从这来：

     `avatar` 既可能是 1~2 个字符的**首字**（"林"），
     也可能是几万字符的 **data:image/jpeg;base64,...**。
     渲染层若不分流、一律当文本塞进 div：

       · `escapeHtml(dataUrl)` → 只转义 &<>"' 五个字符，对 base64 完全无感
         → 一整屏「很长的乱码」（用户原话）
       · `textContent = dataUrl` → 同一个错误的另一种写法

     另外 `habitat_avatar` 曾是**全局单键**，换账号登录会读到上一个人的头像。

     ⚠️ 判据必须**正负双向**。只写 `源码里出现了 avatarKeyFor 这个标识符`
     这种「存在性」断言是没用的 —— 把函数改成 `=> AVATAR_KEY_LEGACY`（也就是
     把全局单键这个 bug 原样写回来）标识符照样在，断言照样绿。
     实测过：只查字符串存在，四个缺陷注入一个都没抓到（全绿）。
     所以下面统一走「抠出函数体 / 分支体 → 断言里面是正确写法、且没有削弱写法」。 */

  /* 抠出一段函数的**实现**。
     ⚠️ 两种形态都要支持，这个项目里都有：
       · 函数声明 / 方法：`function avatarInner(...) { ... }` —— 从形参表后第一个 `{` 起配对
       · 箭头函数（把整个表达式当体）：`const avatarKeyFor = (u) => `xxx`;` ——
         它没有 `{`，硬套大括号配对会一路吞到文件末尾（或直接返回空）。
     所以先判断签名后面是不是 `=>`：是就取到该行末尾（含跨行模板串时取到 `;`），
     不是才走大括号配对。 */
  const fnBody = (src, signature) => {
    const at = src.indexOf(signature);
    if (at < 0) return "";
    let i = at + signature.length;
    /* 跳过形参表（若签名里还没写完）找到 `{` 或 `=>` */
    let depthParen = 0;
    for (; i < src.length; i += 1) {
      const ch = src[i];
      if (ch === "(") depthParen += 1;
      else if (ch === ")") depthParen -= 1;
      else if (depthParen <= 0 && ch === "{") break;
      else if (depthParen <= 0 && ch === "=" && src[i + 1] === ">") {
        /* 箭头函数：体就是 `=>` 后面那个表达式 */
        const bodyStart = i + 2;
        const semi = src.indexOf(";", bodyStart);
        return src.slice(bodyStart, semi < 0 ? src.length : semi + 1);
      }
    }
    if (i >= src.length) return "";
    /* 大括号配对 */
    let depth = 0;
    for (let j = i; j < src.length; j += 1) {
      if (src[j] === "{") depth += 1;
      else if (src[j] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(i, j + 1);
      }
    }
    return "";
  };
  /* 从某个锚点起截一段（用于内联在事件委托里的分支，它们不是独立函数） */
  const sliceFrom = (src, anchor, len) => {
    const at = src.indexOf(anchor);
    return at < 0 ? "" : src.slice(at, at + len);
  };

  /* ① 渲染必须分流：不能再有任何「把 avatar 当文本」的残留 */
  const textAvatarSpots = [...app.matchAll(/escapeHtml\(\s*[^)]*\.avatar[^)]*\)/g)].map((m) => m[0]);
  check("没有把 avatar 直接交给 escapeHtml 当文本渲染的残留",
    textAvatarSpots.length === 0, textAvatarSpots.join(" ; "));

  const textContentAvatar = [...app.matchAll(/textContent\s*=\s*[^;\n]*\.avatar/g)].map((m) => m[0]);
  check("没有 textContent = xxx.avatar 的残留（data URL 会原样铺成乱码）",
    textContentAvatar.length === 0, textContentAvatar.join(" ; "));

  /* ② avatarInner 必须**真的**按 data URL 分流。
     正：函数体里出现 isUsableAvatarDataUrl(raw) 这个条件，且真图分支返回 <img>。
     负：不能是 `if (false)` / `if (0)` 这类被短路掉的条件。 */
  const innerBody = fnBody(app, "function avatarInner(");
  check("avatarInner 的函数体里真的判了 isUsableAvatarDataUrl(raw)",
    innerBody !== "" && /isUsableAvatarDataUrl\(raw\)/.test(innerBody));
  check("avatarInner 的真图分支真的返回 <img>（不是把 data URL 当文本返回）",
    innerBody !== "" && /return\s*`<img/.test(innerBody));
  check("avatarInner 的分流条件不是被短路掉的假条件",
    innerBody !== "" && !/if\s*\(\s*(false|0)\s*\)/.test(innerBody));
  /* isUsableAvatarDataUrl 本身要认 data:image/*;base64 —— 这是「别把首字当图」的关口 */
  const usableBody = fnBody(app, "function isUsableAvatarDataUrl(");
  check("isUsableAvatarDataUrl 要求 data:image/*;base64 前缀（挡坏图与纯文本）",
    usableBody !== "" && /data:image/i.test(usableBody) && /base64/i.test(usableBody));

  /* ③ 存储必须按账号隔离。
     正：avatarKeyFor 的函数体里真的把用户名拼进键（模板串含 `::`）。
     负：不可以直接返回那个全局常量 —— 那正是「换账号串号」的原始 bug。 */
  const keyBody = fnBody(app, "const avatarKeyFor =");
  check("avatarKeyFor 真的把账号名拼进存储键（不再是全局单键）",
    keyBody !== "" && /AVATAR_KEY_LEGACY/.test(keyBody) && /::/.test(keyBody));
  check("avatarKeyFor 没有退化成直接返回全局键（那等于换账号串号原样复现）",
    keyBody !== "" && !/=>\s*AVATAR_KEY_LEGACY\s*;/.test(keyBody));
  check("写入时按当前账号取键（writeCustomAvatar 体内走 avatarKeyFor）",
    /function writeCustomAvatar\(/.test(app) && /avatarKeyFor\(currentAccountName\(\)\)/.test(app));
  check("登出时重置「当前是谁」的指针（否则下个账号会读到上一个人的头像）",
    /function markActiveAccount\(/.test(app) && /activeAccountName\s*=\s*""/.test(app));

  /* ④ 「移除」必须两边一起清 —— 只删本机的话，服务端那条会被 hydrate 塞回来，
        用户看到的现象就是「取消了却自己变回来」。
        正：这个分支里真的发起了 api("/api/me/avatar" 请求。
        负：不能拿一个永不发生的 promise（Promise.resolve）把网络调用顶替掉。 */
  const removeBlock = sliceFrom(app, 'action === "remove-avatar"', 1400);
  check("找到了 remove-avatar 分支（锚点没漂）", removeBlock !== "");
  check("「移除头像」真的发起了清空服务端的请求（只清本机会「自己变回来」）",
    /api\(\s*"\/api\/me\/avatar"/.test(removeBlock) && /writeCustomAvatar\(\s*""\s*\)/.test(removeBlock));
  check("「移除头像」的服务端调用没有被空 promise 顶替",
    removeBlock !== "" && !/Promise\.resolve\(\s*\{\}\s*\)\.then/.test(removeBlock));

  /* 选系统色板 = 想用自带头像，自定义图必须一并撤掉（否则 <img> 盖在色块上，看着像坏了）。
     ⚠️ 锚点要选**点击处理器里那一行**（`profileDraftColor = swatch.dataset.avatarColor`），
     不能选 `dataset.avatarColor` 的首次出现 —— 那是 renderSelfAvatarPreview 里
     给色板刷 is-active 的那句，窗口会落在渲染代码上，整段断言恒假。 */
  const swatchBlock = sliceFrom(app, "profileDraftColor = swatch.dataset.avatarColor", 1600);
  check("点系统色板时会把自定义头像撤掉（否则照片盖在色块上，像是色板坏了）",
    swatchBlock !== "" && /writeCustomAvatar\(\s*""\s*\)/.test(swatchBlock) && /\/api\/me\/avatar/.test(swatchBlock),
    swatchBlock === "" ? "没找到色板点击分支" : "");

  /* ⑤ 对方要能「实时看见」：服务端改完必须广播，且只发给好友。
     ⚠️ 广播的**调用方**在 server.js（路由里），实现与好友过滤在 src/relay.js，
     两边都要看 —— 只看 relay.js 会漏掉「实现了但没人调用」。
     ⚠️ 负向：不能是 `void 0 && broadcastToFriends(...)`（被短路掉，看着有调用其实不执行）。
     这种「降级成永不执行」的写法是最阴的静默失效：语法合法、无报错、功能全无。 */
  check("服务端改完头像真的广播了 profile-update 给好友",
    /broadcastToFriends\(/.test(relaySrv)
    && /"profile-update"/.test(serverSrv)
    && /broadcastToFriends\(req\.user\.id\s*,/.test(serverSrv));
  check("广播调用没有被短路掉（void 0 && / false && 这类）",
    !/(?:void\s+0|false|0)\s*&&\s*broadcastToFriends/.test(serverSrv));
  check("资料广播按好友关系过滤，不是全站在线用户",
    /getFriendIds\(/.test(relaySrv) && /friendIds\.has\(/.test(relaySrv));
  check("前端收到 profile-update 后更新对应好友并重绘",
    /relay\.onProfileUpdate\(/.test(app) && /f\.serverId === envelope\.userId/.test(app));
}

/* ── 13. 写 localStorage 无保护：抛错就把后续流程一起带走 ── */
console.log("\n13. localStorage.setItem 无保护（抛错＝数据改了、界面没改）");

/**
 * 找出「未受 try 保护、且后面还跟着渲染调用」的 setItem。
 *
 * 为什么只盯「后面有渲染」的那些：setItem 抛错本身只是「没存进去」，
 * 用户顶多下次要重设一次；**真正致命的是它把同函数后面的语句一起中断**——
 * 内存里的数据已经改了，界面却没刷，用户看到的是「点了没反应」。
 *
 * 判据形态：**行级启发式**，不做全量词法分析。
 * ⚠️ 一开始写的是逐字符扫描 + 花括号配平，结果**装置自检直接把它证伪了**：
 *   app.js 里有大量正则字面量（`replace(/.../g)`），逐字符扫描会把正则里的
 *   花括号当成代码，括号计数一漂移，`try` 栈就再也不弹出 ——
 *   于是全部 setItem 都被判成「已保护」，一条都报不出来。
 * 换成行级之后不吃这个亏：app.js 的 `try {` 与 `} catch` 一律单独成行、
 * 缩进规范，正则字面量几乎不会出现在行首。
 * 代价是「单行 try」需要单独认一下 —— 见下面 guarded 的第二个分支。
 */
function scanUnprotectedSetItem(source) {
  const lines = source.split(/\r?\n/);

  /* 第一遍：算出所有 try 块的 [起始行, 结束行]（0-based，闭区间）。
     app.js 的 `try {` 与 `} catch` 一律单独成行且缩进规范，
     所以用「缩进 >= 当前行的最近一个未闭合 try」来配平就够了。 */
  const open = [];
  const ranges = [];
  lines.forEach((raw, idx) => {
    const t = raw.trim();
    if (!t) return;
    const ind = raw.length - raw.trimStart().length;
    /* 单行写法 `try { ... } catch { }` —— 自己开头自己结尾，不进栈 */
    if (/^try\s*\{/.test(t)) {
      if (!/\}\s*catch/.test(t)) open.push({ ind, line: idx });
      return;
    }
    if (/^\}\s*(catch|finally)\b/.test(t)) {
      while (open.length && open[open.length - 1].ind >= ind) {
        const o = open.pop();
        ranges.push([o.line, idx]);
      }
    }
  });
  while (open.length) { const o = open.pop(); ranges.push([o.line, lines.length - 1]); }

  /* 第二遍：挑出既没被 try 保护、后面又还有渲染调用的 setItem */
  const problems = [];
  lines.forEach((raw, idx) => {
    if (!raw.includes("localStorage.setItem")) return;

    const oneLiner = /try\s*\{[^}]*localStorage\.setItem[^}]*\}\s*catch/.test(raw);
    if (oneLiner) return;

    const indent = raw.length - raw.trimStart().length;
    /* 在某个 try 体内：该行缩进严格大于 try 所在行，且行号落在块内 */
    const guarded = ranges.some(([a, b]) =>
      a < idx && idx <= b && (lines[a].length - lines[a].trimStart().length) < indent);
    if (guarded) return;

    /* 后面还有没有渲染类调用？（往后 40 行内粗略看） */
    const tail = lines.slice(idx + 1, idx + 41).join("\n");
    const rendered = /\b(render\w+|showToast|syncCallButtons|updateMessageStatusUI|apply\w*UI)\s*\(/.test(tail);
    if (rendered) problems.push({ line: idx + 1, text: raw.trim() });
  });

  return problems;
}

/* 第二类：**低层 setter**。
   `setPref` / `setToken` / `setFriendPref` 这种「统一写入口」的危险不在函数体里
   —— 它们后面没有渲染调用，是**调用方**在 setter 之后紧接着改界面：

     setPref("dark", on);   applyTheme();   showToast("深色模式已开启")

   所以判据要顺着调用链看：setter 体内 setItem 没保护 **且** 它的调用点后面
   还有渲染调用。只检查函数体内部（上面那类）会把这三个真缺陷全漏掉。 */
function scanUnprotectedSetters(source) {
  const lines = source.split(/\r?\n/);
  const problems = [];

  const protectedInBody = (bodyLines) => {
    const text = bodyLines.join("\n");
    /* 单行 try：`try { ... setItem ... } catch` */
    if (/try\s*\{[^}]*localStorage\.setItem[^}]*\}\s*(catch|finally)/.test(text)) return true;
    /* 多行 try：看 setItem 前面有没有还没闭合的 `try {` */
    let open = 0;
    for (const l of bodyLines) {
      const t = l.trim();
      if (/^try\s*\{/.test(t) && !/\}\s*catch/.test(t)) open += 1;
      if (/\blocalStorage\.setItem\b/.test(t) && open > 0) return true;
      if (/^\}\s*(catch|finally)\b/.test(t)) open = Math.max(0, open - 1);
    }
    return false;
  };

  lines.forEach((raw, idx) => {
    const m = raw.match(/^\s*function\s+(set[A-Z]\w*)\s*\(/);
    if (!m) return;
    const name = m[1];
    /* 抠函数体（花括号配平） */
    let d = 0, began = false;
    const body = [];
    for (let k = idx; k < lines.length; k += 1) {
      body.push(lines[k]);
      for (const c of lines[k]) {
        if (c === "{") { d += 1; began = true; }
        else if (c === "}") d -= 1;
      }
      if (began && d === 0) break;
    }
    if (!/\blocalStorage\.setItem\b/.test(body.join("\n"))) return;
    if (protectedInBody(body)) return;

    /* 找调用点：**排除定义行本身**
       （`function setToken(t) {` 也能被 `setToken(` 匹配到 —— 会把定义当调用点） */
    const callRx = new RegExp(`(^|[^\\w.])${name}\\s*\\(`);
    const callSites = [];
    lines.forEach((l, j) => {
      if (j === idx) return;
      if (!callRx.test(l)) return;
      const tail = lines.slice(j + 1, j + 6).join("\n");
      if (/\b(render\w+|showToast|apply\w*|sync\w+|update\w+|refresh\w+)\s*\(/.test(tail)) {
        callSites.push(j + 1);
      }
    });

    if (callSites.length) {
      problems.push({ line: idx + 1, name, callSites });
    }
  });

  return problems;
}

{
  const real = scanUnprotectedSetItem(read("public/app.js"));
  check("app.js 中「无 try 保护且后面跟着渲染」的 setItem 为 0 处",
    real.length === 0,
    real.length ? real.map((p) => `L${p.line}`).join(", ") : "");

  const realSetters = scanUnprotectedSetters(read("public/app.js"));
  check("app.js 中「无保护的低层 setter + 调用点后面跟渲染」为 0 处",
    realSetters.length === 0,
    realSetters.length ? realSetters.map((p) => `${p.name}@L${p.line}`).join(", ") : "");

  /* 装置自检（正负双向的「负」）——
     把修复好的写法**改回缺陷版**，扫描器必须报出来。
     只验「真实源码没问题」是不够的：扫描器本身写错了也会显示全绿
     —— 这一版扫描器的第一稿就是这么被抓出来的（正则字面量把括号计数打偏）。 */
  const appSrc = read("public/app.js");
  const injections = [
    {
      name: "deleteFriend",
      body: {
        from: `  try {\n    const prefs = readFriendPrefs();\n    if (prefs[id]) {\n      delete prefs[id];\n      localStorage.setItem("habitat_friend_prefs", JSON.stringify(prefs));\n    }\n  } catch { /* 本机存不下：删除照常，备注可能残留 */ }`,
        to: `  const prefs = readFriendPrefs();\n  if (prefs[id]) {\n    delete prefs[id];\n    localStorage.setItem("habitat_friend_prefs", JSON.stringify(prefs));\n  }`,
      },
    },
    {
      name: "setPref",
      body: {
        from: `  try { localStorage.setItem("habitat_prefs", JSON.stringify(prefs)); } catch { /* 存不下不影响本次设置生效 */ }`,
        to: `  localStorage.setItem("habitat_prefs", JSON.stringify(prefs));`,
      },
      setter: true,
    },
    {
      name: "setToken",
      body: {
        from: `function setToken(t) {\n  try {\n    if (t) localStorage.setItem("habitat_token", t);\n    else localStorage.removeItem("habitat_token");\n  } catch { /* 存储不可用：本次会话仍照常，只是刷新后需要重新登录 */ }\n}`,
        to: `function setToken(t) {\n  if (t) localStorage.setItem("habitat_token", t);\n  else localStorage.removeItem("habitat_token");\n}`,
      },
      setter: true,
    },
  ];
  for (const inj of injections) {
    if (!appSrc.includes(inj.body.from)) {
      check(`装置自检：${inj.name} 的注入锚点存在`, false, "源码变了，锚点没对上");
      continue;
    }
    const mutated = appSrc.replace(inj.body.from, inj.body.to);
    const found = inj.setter
      ? scanUnprotectedSetters(mutated).map((p) => p.line)
      : scanUnprotectedSetItem(mutated).map((p) => p.line);
    check(`装置自检：把 ${inj.name} 改回缺陷版后，扫描器必须报出来`,
      found.length > 0,
      found.length ? `报出 L${found.join(", L")}` : "❌ 扫描器没报 → 判据形同虚设");
  }

  /* 装置自检（反向哨兵）——不该报的别报，避免「宁滥勿缺」把好代码也判红。
     一处 setItem 后面没有渲染调用时，即使没 try 也不该进报告。 */
  check("装置自检：后面没有渲染调用的裸 setItem 不误报",
    scanUnprotectedSetItem(`function onlyStore() {\n  localStorage.setItem("k", "v");\n}\n`).length === 0);
  /* 另一个反向哨兵：包在 try 里、后面有渲染，不该报 */
  check("装置自检：包在 try 里的 setItem（后面有渲染）不误报",
    scanUnprotectedSetItem(`function f() {\n  try {\n    localStorage.setItem("k", "v");\n  } catch {}\n  renderFriends();\n}\n`).length === 0);
}

/* ── 14. 存储故障下的真实行为（跑 app.js 抽出的真函数） ── */
console.log("\n14. 存储抛 QuotaExceededError 时，关键流程是否还能走完");

{
  /* ⚠️ 这一段的做法值得说明：**不用桩件替换全局**，而是把 localStorage
     变成被测函数的**形参**，再把 app.js 里抽出的真实源码包进 new Function。
     原因：前两版装置都坏在作用域上 ——
       · 替换 `window.localStorage.setItem` 对「裸 localStorage 引用」无效（假阴性）
       · `with (ctx) {}` 在严格模式/模块作用域下被禁（ReferenceError）
     形参注入的作用域是确定的，不依赖任何隐式查找。 */
  const appSrc = read("public/app.js");

  function extractFunction(name) {
    const srcLines = appSrc.split(/\r?\n/);
    const start = srcLines.findIndex((l) =>
      new RegExp(`^\\s*(async\\s+)?function\\s+${name}\\s*\\(`).test(l));
    if (start === -1) return null;
    let d = 0, began = false;
    const out = [];
    for (let k = start; k < srcLines.length; k += 1) {
      out.push(srcLines[k]);
      for (const c of srcLines[k]) {
        if (c === "{") { d += 1; began = true; }
        else if (c === "}") d -= 1;
      }
      if (began && d === 0) return out.join("\n");
    }
    return null;
  }

  const bomb = () => ({
    getItem: () => null,
    setItem: () => { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; },
    removeItem: () => { },
  });
  const store = () => { const s = {}; return {
    getItem: (k) => (k in s ? s[k] : null),
    setItem: (k, v) => { s[k] = v; },
    removeItem: (k) => { delete s[k]; },
    _s: s,
  }; };

  // setPref：调用方后面跟着 applyTheme / renderMessages，不能被中断
  {
    const body = extractFunction("setPref");
    check("能抽出 setPref 真实源码", !!body);
    if (body) {
      const calls = { theme: 0, toast: 0 };
      const run = new Function(
        "localStorage", "readAppPrefs", "applyTheme", "showToast",
        `${body}\nreturn function (k, v) { setPref(k, v); applyTheme(); showToast("x"); };`
      )(bomb(), () => ({}), () => { calls.theme += 1; }, () => { calls.toast += 1; });
      let threw = null;
      try { run("dark", true); } catch (e) { threw = e.name; }
      check("setPref：存储抛错时不再向外抛", threw === null, threw || "");
      check("setPref：存储抛错后，调用方后续的 applyTheme/showToast 照常执行",
        calls.theme === 1 && calls.toast === 1, `theme=${calls.theme} toast=${calls.toast}`);
    }
  }

  // setToken：登录最后一步，抛出去会让「服务端已认证成功」变成「登录失败」
  {
    const body = extractFunction("setToken");
    check("能抽出 setToken 真实源码", !!body);
    if (body) {
      const fn = new Function("localStorage", `${body}\nreturn setToken;`)(bomb());
      let threw = null;
      try { fn("t"); } catch (e) { threw = e.name; }
      check("setToken：存储抛错时不再向外抛", threw === null, threw || "");
      /* 负向哨兵：正常存储下必须真的写进去，别用「一律不写」来蒙混过关 */
      const good = store();
      new Function("localStorage", `${body}\nreturn setToken;`)(good)("tok-1");
      check("setToken：正常存储路径仍能写入（不是一律不写）",
        good._s.habitat_token === "tok-1", `实际=${good._s.habitat_token}`);
    }
  }

  // deleteFriend：内存已删、界面必须跟着刷（本轮最严重的一处）
  {
    const body = extractFunction("deleteFriend");
    check("能抽出 deleteFriend 真实源码", !!body);
    if (body) {
      const friends = [{ id: "f1", name: "甲" }, { id: "f2", name: "乙" }];
      const conversations = { f1: {}, f2: {} };
      const seed = { habitat_friend_prefs: JSON.stringify({ f2: { note: "x" } }) };
      const calls = { msg: 0, info: 0, fr: 0, toast: 0 };
      const fn = new Function(
        "localStorage", "friends", "conversations", "activeId", "readFriendPrefs",
        "renderMessages", "renderInfo", "renderFriends", "showToast", "$",
        `${body}\nreturn deleteFriend;`
      )(
        { getItem: (k) => (k in seed ? seed[k] : null),
          setItem: () => { const e = new Error("q"); e.name = "QuotaExceededError"; throw e; },
          removeItem: () => { } },
        friends, conversations, "f2",
        () => JSON.parse(seed.habitat_friend_prefs || "{}"),
        () => { calls.msg += 1; }, () => { calls.info += 1; },
        () => { calls.fr += 1; }, () => { calls.toast += 1; },
        () => ({ value: "" }),
      );
      let threw = null;
      try { fn("f2"); } catch (e) { threw = e.name; }
      check("deleteFriend：存储抛错时不再向外抛", threw === null, threw || "");
      check("deleteFriend：数据确实已删（前置条件成立）",
        friends.length === 1 && !("f2" in conversations), `friends=${friends.length}`);
      check("deleteFriend：内存删完之后，界面刷新四件套全部照跑",
        calls.msg === 1 && calls.info === 1 && calls.fr === 1 && calls.toast === 1,
        `msg=${calls.msg} info=${calls.info} friends=${calls.fr} toast=${calls.toast}`);
    }
  }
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
        /* ⚠️ 必须提供 fetch 桩。
           app.js 在「中继连上」时会拉一次待处理好友请求（给「加好友」打红点），
           而 jsdom 没有内置 fetch —— 不桩的话初始化直接抛
           `ReferenceError: fetch is not defined`，整个运行时测试崩掉。
           返回一个形状够用的空响应即可：这个测试只关心 DOM 结构。 */
        if (!window.fetch) {
          window.fetch = async () => ({
            ok: true,
            status: 200,
            json: async () => ({ users: [], incoming: [], outgoing: [], requests: [], ok: true }),
            text: async () => "",
          });
        }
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

    /* data-preview 这整组属性是静态扫描最容易看走眼的地方：
       读取方写成了 const d = el.dataset 之后 d.previewFileId，
       正则得追别名才认得出来。这里真点一下，用行为兜底 ——
       断言预览收到的是**元素上的值**，而不是兜底文案。 */
    const holder = window.document.createElement("div");
    holder.innerHTML = '<div id="__pv" data-preview data-preview-file-id="F-1"'
      + ' data-preview-name="季度报表.pdf" data-preview-kind="image" data-preview-src="blob:stub"></div>';
    window.document.body.appendChild(holder);
    const pv = window.document.getElementById("__pv");
    const backdrop = window.document.querySelector("#preview-backdrop");
    check("预览层节点存在", !!backdrop, "");
    if (pv && backdrop) {
      pv.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 250));
      check("点带 data-preview 的元素会打开预览层", backdrop.hidden === false,
        `hidden=${backdrop.hidden}`);
      const nameEl = window.document.querySelector("#preview-name");
      check("预览标题取自 data-preview-name（不是兜底的『文件预览』）",
        (nameEl?.textContent || "") === "季度报表.pdf", `"${nameEl?.textContent || ""}"`);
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

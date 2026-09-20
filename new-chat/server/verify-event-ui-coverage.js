/**
 * 扫一遍：app.js 里每个 relay 事件订阅，有没有「运行时 DOM 断言」守着。
 *
 * 背景：静态断言守源码形状，守不住「事件真的把界面改了」。
 * is-connecting 与 typing 当年静态全绿却界面不动，就是因为缺这一层。
 * 所以这里逐个事件列出它改的 DOM 目标，再看验证脚本里有没有真去数过这些节点。
 *
 * 用法：npm run test:eventui:coverage
 *
 * ⚠️ 这是**找缺口的工具**，不是门禁：它按启发式规则扫，会有误判，
 *    报「缺」不等于一定有 bug，但值得逐个看一眼。
 *    已知盲区：只认 `$(...)` 和下面这张**手工维护**的间接调用表，
 *    处理器若走别的路径改 DOM 仍会漏报。
 *    反过来的漏报同样危险：早版本认不出 showToast / setCallStatus，
 *    把刚补上断言的 onError / onCallAnswer 报成「只 emit」，
 *    害人去追一个根本不存在的缺口。
 */
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const app = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");

// 所有验证脚本合起来，作为「有没有被测到」的语料
const verifyFiles = fs.readdirSync(ROOT).filter((f) => /^verify-.*\.js$/.test(f));
const corpus = verifyFiles
  .map((f) => fs.readFileSync(path.join(ROOT, f), "utf8"))
  .join("\n");

/* 切出每个订阅的处理器体：窗口在**下一个订阅**处收尾，
   固定长度会跨到隔壁处理器，报错就指错人了。 */
const starts = [...app.matchAll(/relay\.on[A-Za-z]+\(/g)].map((m) => m.index);
const handlers = starts.map((at, i) => {
  const end = i + 1 < starts.length ? starts[i + 1] : at + 900;
  const body = app.slice(at, end);
  return { name: body.match(/relay\.(on[A-Za-z]+)\(/)[1], body };
});

/* 运行时覆盖 = 两件事同时成立：
   (1) 有人在 jsdom 里**真的 emit 过**这个事件（只提事件名的静态断言不算）
   (2) emit 之后真的去数过它改的 DOM

   只查 (2) 会漏判「节点被别的测试顺带查过」，只查 (1) 会漏判
   「emit 了但没人验界面」。两条缺一不可。 */
const domTargets = (body) => {
  const ids = [
    ...[...body.matchAll(/\$\(\s*["']#([a-zA-Z0-9_-]+)["']/g)].map((m) => m[1]),
    /* 少数处理器用 getElementById 而不是 $()，不认会漏报（onKeyExchange 就是） */
    ...[...body.matchAll(/getElementById\(\s*["']([a-zA-Z0-9_-]+)["']/g)].map((m) => m[1]),
  ];
  const cls = [...body.matchAll(/classList\.(?:add|remove|toggle)\(\s*["']([a-zA-Z0-9_-]+)["']/g)].map((m) => m[1]);
  /* 处理器多半是调 render*() 改 DOM 的，自己不直接 $(...)。
     不把这层展开的话，onRead / onAck / onRecall / onPresence 都会被误报成
     「不直接改 DOM」—— 而它们其实都有运行时断言。
     一个会误报的审计工具比没有更危险。 */
  if (/\brenderMessages\s*\(/.test(body)) ids.push("message-list");
  if (/\brenderFriends\s*\(/.test(body)) ids.push("friend-list");
  if (/\brenderInfo\s*\(/.test(body)) ids.push("header-status");
  /* 第二层间接：处理器常常只是转手调一个函数，DOM 改动在那个函数里。
     不展开的话 onMessage / onError / onCallAnswer / onOfflineDelivered
     会被报成「不直接改 DOM」—— 而它们其实都有运行时断言。 */
  const INDIRECT = [
    [/\bappendIncoming\s*\(/, "message-list"],
    [/\bhandleIncomingFileChunk\s*\(/, "message-list"],
    [/\bshowToast\s*\(/, "toast"],
    [/\bsetCallStatus\s*\(/, "call-status"],
    [/\bupdateMyPresence\s*\(/, "link-indicator"],
    /* onRead 改的是单条消息的状态文字，走 updateMessageStatusUI
       （只更新那一条，**不整页重绘** —— 整页重绘会把 DOM 换掉、
       过渡动画没机会播）。不登记它就会被永久报成「只 emit」，
       追一个根本不存在的缺口。 */
    [/\bupdateMessageStatusUI\s*\(/, "message-list"],
    /* onCallIce **本就该静默**（候选比应答先到是常态），
       它可观测的落点不是「改了什么」，而是「提示条没被写脏」。
       ⚠️ 判据必须跟着实现走：候选逻辑重构成 addOrBufferIce / flushPendingIce
       之后，处理器里**不再出现** addIceCandidate 字面量 ——
       老映射当场失效，onCallIce 被误报成「只 emit」。 */
    [/addOrBufferIce\s*\(|flushPendingIce\s*\(|addIceCandidate\s*\(/, "toast"],
  ];
  for (const [re, id] of INDIRECT) if (re.test(body)) ids.push(id);
  return { ids: [...new Set(ids)], cls: [...new Set(cls)] };
};

/* onCallOffer → callOffer（relay 内部就是这么映射的） */
const eventKey = (name) => name.replace(/^on/, "").replace(/^[A-Z]/, (c) => c.toLowerCase());

const rows = handlers.map((h) => {
  const { ids, cls } = domTargets(h.body);
  const key = eventKey(h.name);
  const emitted = corpus.includes(`_emit("${key}"`) || corpus.includes(`_emit('${key}'`);
  const assertedIds = ids.filter((id) =>
    new RegExp(`(querySelector|getElementById)\\([^)]*["']#?${id}["']`).test(corpus));
  const assertedCls = cls.filter((c) => corpus.includes(c));
  const domAsserted = assertedIds.length > 0 || assertedCls.length > 0;
  return {
    name: h.name, ids, cls, assertedIds, assertedCls,
    emitted, domAsserted,
    covered: emitted && domAsserted,
  };
});

console.log("\n═══ relay 事件 → UI 的运行时覆盖 ═══\n");
console.log("事件".padEnd(18) + "emit?  DOM?  覆盖    改的 DOM");
console.log("─".repeat(88));
for (const r of rows) {
  const mark = r.covered ? "✓ 是" : (r.emitted ? "✗ 只 emit" : (r.domAsserted ? "✗ 只查 DOM" : "✗ 无"));
  const yes = (b) => (b ? " 有 " : " 无 ");
  const dom = [...r.ids.map((i) => "#" + i), ...r.cls.map((c) => "." + c)].join(" ") || "(无)";
  console.log(r.name.padEnd(18) + yes(r.emitted) + " " + yes(r.domAsserted) + "  " + mark.padEnd(10) + dom);
}
const missing = rows.filter((r) => !r.covered);
console.log("─".repeat(88));
console.log(`共 ${rows.length} 个订阅，真正有运行时覆盖 ${rows.length - missing.length} 个`);
if (missing.length) console.log("缺失：" + missing.map((m) => m.name).join(" · "));
console.log("");

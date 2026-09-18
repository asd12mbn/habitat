/**
 * 给 verify-event-ui.js 注入缺陷，验证断言真的会失败。
 *
 * 静态断言和运行时断言都可能「写得漂亮但抓不住东西」——
 * 只有把它还原成缺陷版、看着它变红，才算证明这条断言有效。
 *
 * 用法：node verify-event-ui-defects.js
 *
 * 本脚本**不碰**仓库里的 public/app.js：缺陷版写到 os.tmpdir()，
 * 用 HABITAT_APP_PATH 指给 verify-event-ui.js 去读。
 *
 * 为什么非要绕这一圈：早期版本是就地改写 app.js 再还原，看起来有
 * try/finally 兜底，实际挡不住中断 —— 进程被信号终止时 finally 不执行，
 * 而在 Windows 上连信号处理器都收不到（Git Bash 的 kill 走 TerminateProcess）。
 * 实测过一次：跑到一半被超时掐断，仓库里就留下一份带缺陷的 app.js。
 * **不去写它，才是唯一靠得住的办法。**
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");

const ROOT = __dirname;
const APP = path.join(ROOT, "public", "app.js");
/* 缺陷版落在这里，仓库里的 app.js 一个字节都不动 */
const PATCHED = path.join(os.tmpdir(), "habitat-app.js.patched");
const RUN = "node verify-event-ui.js";

const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
const appHashBefore = sha(fs.readFileSync(APP, "utf8"));

/* 必须归一化行尾：Windows 工作区里 git（autocrlf）会把 app.js 写成 CRLF，
   而缺陷目标串里的换行写的是 \n。**所有跨行的目标串都会因此匹配不上**，
   而且只在这台机器上不报，换个检出方式就成了玄学故障。
   （早期版本靠「用 LF 就地重写 app.js」歪打正着掩盖了这一点。） */
const original = fs.readFileSync(APP, "utf8").replace(/\r\n/g, "\n");

// [名称, 目标串, 替换串, 期望失败的断言文字]
const DEFECTS = [
  [
    "D1 正在输入：还原成「拿 serverId 直接比 activeId」",
    `      const typingFriend = friends.find((f) => f.serverId === fromId);\n      const typingKey = typingFriend ? typingFriend.id : fromId;\n      if (typingKey === activeId) {`,
    `      if (fromId === activeId) {`,
    "当前会话的人打字时显示",
  ],
  [
    "D2 重连指示灯：收到事件但不切 is-connecting",
    `    dot.className = "link-indicator is-connecting";`,
    `    /* DEFECT: 不切类 */`,
    "收到重连事件后指示灯切到 is-connecting",
  ],
  [
    "D3 正在输入：不再自动收起",
    `        _typingTimer = setTimeout(() => $("#typing-indicator").classList.remove("is-visible"), 2000);`,
    `        _typingTimer = setTimeout(() => {}, 2000);`,
    "2 秒后自动收起",
  ],
  [
    "D4 已读回执：还原成「不映射 serverId」",
    `      const friend = friends.find((x) => x.serverId === envelope.from);\n      const key = friend ? friend.id : envelope.from;`,
    `      const key = envelope.from;`,
    "对方回执后状态变成「已读」",
  ],
  [
    /* 目标串必须带上下文：onRead 与 onRecall 里都有
       `if (key === activeId) renderMessages();`，只写这一行会误伤到 onRecall，
       于是「已读」那条安然通过、反倒是撤回挂了 —— 报错指错地方。 */
    "D5 已读回执：改了数据但不重绘",
    `      if (!changed) return;\n      if (key === activeId) renderMessages();`,
    `      if (!changed) return;\n      if (false) renderMessages();`,
    "对方回执后状态变成「已读」",
  ],
  [
    /* 期望文案要照缺陷的真实后果写：recalled=false 时 text 仍被删掉，
       所以「原文消失」依然成立，真正会挂的是「换成撤回占位」。 */
    "D6 撤回：不把消息标记为已撤回",
    `      message.recalled = true;`,
    `      message.recalled = false;`,
    "撤回后换成撤回占位",
  ],
  [
    "D7 来电：拨号了但不弹接听界面",
    `      $("#incoming-backdrop").hidden = false;`,
    `      /* DEFECT: 不显示 */`,
    "对方拨号后弹出接听界面",
  ],
  [
    "D8 来电：挂断不校验是谁挂的",
    `      if (incomingOffer && incomingOffer.from === envelope.from) {`,
    `      if (incomingOffer) {`,
    "无关人员的挂断不会收起来电界面",
  ],
  [
    "D9 送达回执：收到 ack 但不推进状态",
    `        hit.status = "已送达";`,
    `        /* DEFECT: 不推进 */`,
    "送达回执让状态变成「已送达」",
  ],
  [
    "D10 送达回执：不校验 status === delivered",
    `      if (envelope.status !== "delivered" || !envelope.id) return;`,
    `      if (!envelope.id) return;`,
    "非 delivered 的回执不会推进状态",
  ],
  [
    "D11 上下线：收到 presence 但不改好友状态",
    `      if (f) { f.online = online; f.status = online ? (status || "online") : "offline"; }`,
    `      if (false) { f.online = online; f.status = online ? (status || "online") : "offline"; }`,
    "对方上线后会话头显示「在线」",
  ],
  [
    "D12 上下线：改了数据但不重绘",
    `      if (f) { f.online = online; f.status = online ? (status || "online") : "offline"; }\n      renderFriends(searchQuery);\n      renderInfo();`,
    `      if (f) { f.online = online; f.status = online ? (status || "online") : "offline"; }\n      /* DEFECT: 不重绘 */`,
    "对方上线后会话头显示「在线」",
  ],
  [
    "D13 通话：接通了但不撤 45 秒计时器（满 45 秒自挂断）",
    `      if (callSession.ringTimer) { clearTimeout(callSession.ringTimer); callSession.ringTimer = null; }`,
    `      if (false) { clearTimeout(callSession.ringTimer); callSession.ringTimer = null; }`,
    "接通后 45 秒计时器被撤掉",
  ],
  [
    /* 这条验的是「空转守卫」本身：如果压根没设计时器，
       后面「接通后被撤掉」那条会因为本来就没有而通过 —— 假绿。 */
    "D14 通话：呼叫阶段压根不设 45 秒计时器",
    `  callSession.ringTimer = setTimeout(() => {
    if (callSession) { endCall(true); showToast("对方无响应，通话已取消"); }
  }, CALL_RING_TIMEOUT_MS);`,
    `  callSession.ringTimer = null; /* DEFECT */`,
    "呼叫阶段挂着一个 45 秒的「无人接听」计时器",
  ],
  [
    "D15 通话：接通了但状态文案不更新",
    `      setCallStatus("通话中"); lastCallError = "";`,
    `      lastCallError = "";`,
    "通话状态显示「通话中」",
  ],
  [
    /* 这两行删掉的话，全量断言照样全绿 ——
       verify-prefs-features.js 验的是函数本身，没人验过调用点。 */
    "D16 收到消息不响提示音（删掉调用点）",
    `  playMessageSound();\n  notifyIncoming(friend?.name, text);`,
    `  notifyIncoming(friend?.name, text);`,
    "收到消息时真的响提示音",
  ],
  [
    "D17 收到消息不弹通知（删掉调用点）",
    `  playMessageSound();\n  notifyIncoming(friend?.name, text);`,
    `  playMessageSound();`,
    "切到后台后收到消息会弹通知",
  ],
  [
    "D18 通知：不看 document.hidden（正看着页面也弹）",
    `  if (!document.hidden) return;`,
    `  /* DEFECT: 不看 hidden */`,
    "正看着页面时不弹通知（纯打扰）",
  ],
  [
    "D19 提示音：开关失效（关掉也照响）",
    `  if (getPref("sound") === false) return;`,
    `  /* DEFECT: 不看开关 */`,
    "提示音关掉后收到消息不出声",
  ],
  [
    "D20 状态切换：改了数据但不重绘",
    `         事实依据，改了它前端会误判要去走离线队列。展示层交给 statusView 换算。 */\n      renderFriends(searchQuery);\n      renderInfo();`,
    `         事实依据，改了它前端会误判要去走离线队列。展示层交给 statusView 换算。 */\n      /* DEFECT: 不重绘 */`,
    "对方切成「离开」后会话头跟着变",
  ],
  [
    /* 这条守的是源码注释里那条不变量：隐身只是**看起来**离线，
       顺手把 f.online 置 false 会让前端误判去走离线队列。 */
    "D21 状态切换：隐身时顺手把 f.online 置 false（破坏不变量）",
    `      f.status = status;`,
    `      f.status = status; if (status === "invisible") f.online = false;`,
    "隐身时 f.online 仍是 true",
  ],
  [
    "D22 断线：改了数据但不重绘",
    `      friends.forEach((f) => { f.online = false; f.status = "offline"; });\n      renderFriends(searchQuery);\n      renderInfo();`,
    `      friends.forEach((f) => { f.online = false; f.status = "offline"; });\n      /* DEFECT: 不重绘 */`,
    "断线后当前会话头显示「离线」",
  ],
  [
    "D23 断线：压根不把好友置离线",
    `      friends.forEach((f) => { f.online = false; f.status = "offline"; });`,
    `      /* DEFECT: 不置离线 */`,
    "断线后当前会话头显示「离线」",
  ],
  [
    /* 「只处理当前会话、漏掉其他人」是这类循环最容易犯的错，
       而且当前会话那几条断言照样全绿 —— 只有查**另一个**好友才抓得到。 */
    "D24 断线：只置当前会话好友离线，漏掉其他人",
    `      friends.forEach((f) => { f.online = false; f.status = "offline"; });`,
    `      friends.forEach((f) => { if (f.id === activeId) { f.online = false; f.status = "offline"; } });`,
    "断线后**其他**好友的状态点也熄灭",
  ],
  [
    /* 源码注释特意警告过：不能因为「会话还不存在」就把消息丢了 ——
       新设备 / 清过缓存后收到的第一条消息必然没有对应会话。 */
    "D25 收到消息：会话不存在时直接丢弃",
    `  if (!conversations[key]) conversations[key] = { messages: [], media: [], files: [] };`,
    `  if (!conversations[key]) return;`,
    "会话不存在时照样建档",
  ],
  [
    "D26 解密失败：回退成无信息量的「[密文]」",
    `        text = msg.payload?.ct ? "[收到一条加密消息，当前设备无法解密]" : "[密文]";`,
    `        text = "[密文]";`,
    "解密失败给的是能看懂的降级文案",
  ],
  [
    "D27 解密失败：每次都提示（反复骚扰）",
    `        if (window.__decryptFail === 1) {`,
    `        if (true) {`,
    "连续解密失败只提示一次",
  ],
  [
    "D28 收到消息：把 serverId 当成本地 key（不映射）",
    `      const friend = friends.find((f) => f.serverId === msg.from);\n      const key = friend ? friend.id : msg.from;\n      /* 这里**不能**因为「会话还不存在」就 return 丢弃消息。`,
    `      const key = msg.from;\n      /* 这里**不能**因为「会话还不存在」就 return 丢弃消息。`,
    "能解密时显示真正的消息内容",
  ],
];

let caught = 0;
let missed = 0;

for (const [name, target, replacement, expect] of DEFECTS) {
  if (!original.includes(target)) {
    missed += 1;
    console.log(`\n● ${name}\n   ! 没匹配到目标代码，注入失败（断言措辞或源码变了？）`);
    continue;
  }
  /* 缺陷版只写临时文件，仓库里的 app.js 不动 —— 被中断也不会留脏 */
  fs.writeFileSync(PATCHED, original.replace(target, replacement));
  let out = "";
  try {
    out = execSync(RUN, {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, HABITAT_APP_PATH: PATCHED },
    });
  } catch (e) {
    out = String(e.stdout || "");
  }
  const failedLines = out.split("\n").filter((l) => l.includes("✗")).map((l) => l.trim());
  /* 命中判据必须是「✗ 行里出现期望文案」。
     写成 out.includes(expect) 会连通过的 ✓ 行也算命中 ——
     于是缺陷没被抓到也报「被抓到」，自检自己给出虚假安全感。 */
  const hit = failedLines.some((l) => l.includes(expect));
  if (hit) caught += 1; else missed += 1;
  console.log(`\n● ${name}`);
  console.log(`   ${hit ? "✓ 被抓到" : "✗ 没抓到（断言形同虚设）"}`);
  failedLines.slice(0, 4).forEach((l) => console.log(`     ${l}`));
}

try { fs.unlinkSync(PATCHED); } catch {}

/* 收尾自检：本脚本从头到尾不该碰过仓库里的 app.js。
   判据落在实际内容哈希上，不落在「我有没有调还原函数」这种标志位上。 */
const appHashAfter = sha(fs.readFileSync(APP, "utf8"));
const untouched = appHashAfter === appHashBefore;

console.log(`\n──────────────────────────────`);
console.log(`抓到 ${caught} / ${DEFECTS.length} 个缺陷`);
console.log(`仓库 app.js 未被改动: ${untouched ? "是" : "★ 否 —— 请 git checkout 恢复！"}`);
process.exit(missed === 0 && untouched ? 0 : 1);

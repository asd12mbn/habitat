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
    `      if (!dot || !text) return;
      dot.className = "link-indicator is-connecting";
      dot.title = "连接已断开，正在自动重试";`,
    `      if (!dot || !text) return;
      /* DEFECT: 不切类 */
      dot.title = "连接已断开，正在自动重试";`,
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
    `      if (key === activeId) changedIds.forEach(updateMessageStatusUI);`,
    `      if (false) changedIds.forEach(updateMessageStatusUI); /* DEFECT: 不重绘 */`,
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
    `    relay.onCallEnd((envelope) => {
      if (incomingOffer && incomingOffer.from === envelope.from) {`,
    `    relay.onCallEnd((envelope) => {
      if (incomingOffer) { /* DEFECT: 不校验是谁挂的 */`,
    "无关人员的挂断不会收起来电界面",
  ],
  [
    /* ⚠️ 设计已变：「已送达」的依据现在是**对端的端到端回执**（onDelivered），
       不再是服务端 ack。缺陷目标也必须跟着搬，否则注入失败 ——
       而注入失败只是打印一行「没匹配到」然后 continue，**不报红**，
       等于这几条断言悄悄退出了反向验证。 */
    "D9 送达回执：收到对端回执但不推进状态",
    `            m.status = "已送达";`,
    `            /* DEFECT: 不推进 */`,
    "对端端到端回执让状态变成「已送达」",
  ],
  [
    /* 服务端 ack **不能**推进「已送达」—— 它只证明消息离开了本机
       （服务端只看目标 socket 的 readyState，手机切网时 TCP 静默死亡，
       消息写进死 socket 也照样回 delivered）。 */
    "D10 送达回执：把服务端 ack 也当成「已送达」",
    `      if (envelope.status === "delivered" && envelope.id) window.__serverAcked = envelope.id;`,
    `      if (envelope.status === "delivered" && envelope.id) { window.__serverAcked = envelope.id; const conv = Object.values(conversations).find((c) => (c.messages || []).some((m) => m.id === envelope.id)); const msg = conv?.messages?.find((m) => m.id === envelope.id); if (msg && msg.status === "已发送") { msg.status = "已送达"; renderMessages(); } } /* DEFECT */`,
    "服务端 ack 不会把状态推进成「已送达」",
  ],
  [
    "D11 上下线：收到 presence 但不改好友状态",
    `      if (f) { f.online = online; f.status = online ? (status || "online") : "offline"; }`,
    `      if (false) { f.online = online; f.status = online ? (status || "online") : "offline"; }`,
    "对方上线后会话头显示「在线」",
  ],
  [
    "D12 上下线：改了数据但不重绘",
    `      if (f) { f.online = online; f.status = online ? (status || "online") : "offline"; }\n      renderFriends();\n      renderInfo();`,
    `      if (f) { f.online = online; f.status = online ? (status || "online") : "offline"; }\n      /* DEFECT: 不重绘 */`,
    "对方上线后会话头显示「在线」",
  ],
  [
    /* ⚠️ 名称里的秒数不再写死：超时值改过（45→60 秒），而断言现在
       是从源码 `CALL_RING_TIMEOUT_MS` 里读的，期望文案也不含秒数。
       写死秒数会让这里一旦再改值就失配 —— 而失配是静默的。 */
    "D13 通话：接通了但不撤「无人接听」计时器（到点自挂断）",
    `      if (callSession.ringTimer) { clearTimeout(callSession.ringTimer); callSession.ringTimer = null; }
      if (callSession.dropTimer) { clearTimeout(callSession.dropTimer); callSession.dropTimer = null; }`,
    `      if (false) { /* DEFECT: 不撤「无人接听」计时器 */ }
      if (callSession.dropTimer) { clearTimeout(callSession.dropTimer); callSession.dropTimer = null; }`,
    "接通后「无人接听」计时器被撤掉",
  ],
  [
    /* 这条验的是「空转守卫」本身：如果压根没设计时器，
       后面「接通后被撤掉」那条会因为本来就没有而通过 —— 假绿。 */
    "D14 通话：呼叫阶段压根不设「无人接听」计时器",
    `  callSession.ringTimer = setTimeout(() => {
    /* 一直没人接：结束呼叫并**明确告诉对方**（endCall(true) 会发 call-end）。
       不带这句的话，主叫这边界面关了，被叫那边还在一直响 —— 双方都挂着。
       message 直接传进去，避免 endCall 再补一句「通话已结束」把这条盖掉。 */
    if (callSession) { callSession.outcome = "missed"; endCall(true, "暂时无人接听"); }
  }, CALL_RING_TIMEOUT_MS);`,
    `  callSession.ringTimer = null; /* DEFECT */`,
    "呼叫阶段挂着「无人接听」计时器",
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
    `  /* 正在看页面还弹通知是纯打扰 —— 只在后台时提醒 */
  if (!document.hidden) return;`,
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
    `         事实依据，改了它前端会误判要去走离线队列。展示层交给 statusView 换算。 */\n      renderFriends();\n      renderInfo();`,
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
    `      friends.forEach((f) => { f.online = false; f.status = "offline"; });\n      renderFriends();\n      renderInfo();`,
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
    `async function appendIncoming(key, text, remoteId, quote) {
  if (!conversations[key]) conversations[key] = { messages: [], media: [], files: [] };`,
    `async function appendIncoming(key, text, remoteId, quote) {
  if (!conversations[key]) return; /* DEFECT: 直接丢弃 */`,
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
  [
    /* 目标串必须带上 onCallAnswer 的开头：onCallIce 里有一模一样的一行，
       不带上下文会打错地方（而且 replace 只换第一处，改的其实是应答）。 */
    "D29 应答：不校验是谁答的（别人答也算）",
    `    relay.onCallAnswer(async (envelope) => {\n      if (!callSession || callSession.serverId !== envelope.from) return;`,
    `    relay.onCallAnswer(async (envelope) => {\n      if (!callSession) return;`,
    "无关人员的应答不会影响我这次呼叫",
  ],
  [
    /* 源码注释点名的坑：setRemoteDescription 失败后 pc 停在 connecting、
       不走到 failed，界面会永远停在「正在接通…」。不提示就等于静默失败。 */
    "D30 应答失败：不提示（静默失败）",
    `        endCall(true);\n        showToast("通话接通失败，请重试");`,
    `        endCall(true);`,
    "应答处理失败时明确提示",
  ],
  [
    "D31 应答失败：提示了但不收通话会话（界面卡在通话中）",
    `        endCall(true);\n        showToast("通话接通失败，请重试");`,
    `        showToast("通话接通失败，请重试");`,
    "失败后通话会话被收掉",
  ],
  [
    "D32 中继错误：限流时静默（什么都不说）",
    `      if (err.code === "RATE_LIMITED") {\n        showToast(err.message || "操作过于频繁，请稍后重试");\n        return;\n      }`,
    `      if (err.code === "RATE_LIMITED") return;`,
    "限流时把服务端给的原因说出来",
  ],
  [
    "D33 中继错误：消息过大时静默",
    `      if (err.code === "TOO_LARGE") { showToast("消息过大，请压缩后再发送"); return; }`,
    `      if (err.code === "TOO_LARGE") return;`,
    "消息过大时提示",
  ],
  [
    /* 这条最要命：文件分片在对方离线时不会入队，不说出来用户会以为送到了。 */
    "D34 中继错误：对方离线时静默（用户以为文件送到了）",
    `      if (err.code === "PEER_OFFLINE") { showToast(err.message || "对方不在线，文件未送达"); return; }`,
    `      if (err.code === "PEER_OFFLINE") return;`,
    "对方离线时明确告知文件未送达",
  ],
  [
    "D35 中继错误：断线类也弹窗（和断线提示重复）",
    `      if (err.code === "NOT_CONNECTED") { updateMyPresence(); return; }`,
    `      if (err.code === "NOT_CONNECTED") { showToast("未连接"); return; }`,
    "断线类错误不重复弹窗",
  ],
  [
    "D36 中继错误：离线补投在这里也弹一次（重复）",
    `      if (err.code === "OFFLINE_DELIVERED") return;`,
    `      if (err.code === "OFFLINE_DELIVERED") { showToast("补投"); return; }`,
    "离线补投不在这里弹",
  ],
  [
    "D37 离线补投：0 条也弹窗（空提示）",
    `if (count > 0) showToast(`,
    `if (count >= 0) showToast(`,
    "0 条时不弹窗",
  ],
  [
    /* 只清 token 不提示 = 用户莫名其妙被登出。 */
    "D38 登录失效：静默清 token（用户莫名被登出）",
    `      if (err.code === "UNAUTHORIZED") {\n        showToast("登录状态已失效，请重新登录");\n        setToken(null);\n        return;\n      }`,
    `      if (err.code === "UNAUTHORIZED") {\n        setToken(null);\n        return;\n      }`,
    "登录失效时提示重新登录",
  ],
  [
    "D39 连接建立：onOpen 不刷新指示灯",
    `    relay.onOpen(() => updateMyPresence());`,
    `    relay.onOpen(() => {});`,
    "连上后指示灯切到「已连接」",
  ],
  [
    "D40 连接建立：指示灯亮了但文字不更新",
    `    text.textContent = "已连接";`,
    `    text.textContent = "在线";`,
    "连上后文字是「已连接」",
  ],
  [
    /* 只做「置 true」是这类重置最经典的写法 ——
       断线期间下线的人会一直停在旧值，看起来「在线」却收不到消息。 */
    "D41 重连校准：只置「在线」，不置「离线」（旧值挂着不走）",
    `        f.online = onlineSet.has(f.serverId);`,
    `        f.online = f.online || onlineSet.has(f.serverId);`,
    "重连后把**已下线**的好友也置离线",
  ],
  [
    "D42 重连校准：改了数据但不重绘",
    `      renderFriends();
      renderInfo();
      updateMyPresence();
      /* 重连后服务端的记录已重置为默认，这里把自己选的状态补发回去，`,
    `      /* DEFECT: 不重绘 */
      updateMyPresence();
      /* 重连后服务端的记录已重置为默认，这里把自己选的状态补发回去，`,
    "重连后会话头跟着改",
  ],
  [
    "D43 重连校准：一律按「在线」显示，不用服务端状态表",
    `        f.status = f.online ? (statusMap[f.serverId] || "online") : "offline";`,
    `        f.status = f.online ? "online" : "offline";`,
    "重连后按服务端状态表显示",
  ],
  [
    /* 用户最初报的那个现象：刷新一次页面，「离开」就悄悄变回「在线」。 */
    "D44 重连校准：不把自己选的状态补发回去",
    `         否则刷新一次页面，「离开」就悄悄变回「在线」了。 */\n      reportSelfStatus();`,
    `         否则刷新一次页面，「离开」就悄悄变回「在线」了。 */\n      /* DEFECT: 不补发 */`,
    "重连后把自己选的状态补发回去",
  ],
  [
    /* 「双方都在等对方先发」是这类协议最经典的死锁，
       所以每次重连都要重新推，不能靠 keySentTo 去重。 */
    "D45 重连校准：公钥只推一次（靠去重 → 死锁）",
    `          keySentTo.add(uid);\n          relay.sendSignal("key-exchange", uid, { publicKey: my.pubRaw });`,
    `          if (keySentTo.has(uid)) return;\n          keySentTo.add(uid);\n          relay.sendSignal("key-exchange", uid, { publicKey: my.pubRaw });`,
    "每次重连都重新推一次公钥",
  ],
  [
    "D46 密钥交换：收到对方公钥不回执（死锁）",
    `  if (shouldReply && !replySentTo.has(fromId)) {`,
    `  if (false) {`,
    "收到对方公钥后回执一份",
  ],
  [
    /* ★ 乒乓终止有**两道**防线：`isNewPeerKey`（同一份公钥不再算新）
       和 `replySentTo`。只破坏其中一道不会改变任何行为 ——
       第一版就只改了 replySentTo，缺陷注入后断言照样通过，
       看起来像「断言形同虚设」，其实是**缺陷造得不够狠**。
       想让「再来一次不再回执」真的变红，两道都得拆。 */
    "D47 密钥交换：乒乓停不下来（两道防线一起拆）",
    `  const shouldReply = isNewPeerKey || payload?.needKey === true;\n  if (shouldReply && !replySentTo.has(fromId)) {`,
    `  const shouldReply = true;\n  if (shouldReply) {`,
    "同一份公钥再来一次不再回执",
  ],
  [
    "D48 密钥交换：对方索要公钥时不给",
    `    if (payload?.needKey) {`,
    `    if (false) {`,
    "对方索要公钥时给一份",
  ],
  [
    "D49 密钥交换：失败时静默咽掉（永远解不开却没线索）",
    `        window.__ERR?.push("KX:" + (error?.message || error));`,
    `        /* DEFECT: 静默 */`,
    "密钥交换失败时留痕",
  ],
  [
    /* 候选比应答先到是常见且无害的，把无害的情况也报出来就是噪音。 */
    /* ⚠️ 目标串跟着候选逻辑一起搬：现在走的是 addOrBufferIce / flushPendingIce，
       不再是内联在 onCallIce 里的一小段。老目标串在重构后必然失配，
       而失配是静默的（只打一行「没匹配到」就 continue）。 */
    "D50 通话候选：早到的候选也弹提示（把常态当异常）",
    `  if (!target.pendingCandidates) target.pendingCandidates = [];
  target.pendingCandidates.push(candidate);`,
    `  showToast("通话候选处理失败"); /* DEFECT: 早到是常态，不该惊动用户 */
  if (!target.pendingCandidates) target.pendingCandidates = [];
  target.pendingCandidates.push(candidate);`,
    "候选先到时不报错",
  ],
  [
    "D51 通话候选：加候选失败把通话挂掉",
    `    pc.addIceCandidate(candidate).catch((error) => {
      if (pc.remoteDescription) console.warn("[call] addIceCandidate 失败", error?.name || error);
    });`,
    `    pc.addIceCandidate(candidate).catch((error) => { teardownCall(); });`,
    "加候选失败不会把通话挂掉",
  ],
  [
    /* 新增：早到的候选只攒不补加 = 修了个寂寞。这条守的是「攒了真的会加」。
       不测的话，一个只 push 不 flush 的实现照样能让「先攒起来」那条绿。 */
    "D55 通话候选：攒下来但应答落地后不补加（等于没修）",
    `  for (const candidate of pending.splice(0)) {
    pc.addIceCandidate(candidate).catch((error) => {
      console.warn("[call] 补加候选失败", error?.name || error);
    });
  }`,
    `  pending.splice(0); /* DEFECT: 只清空、不补加 */`,
    "应答落地后把攒下的候选补加进去",
  ],
  [
    /* 新增：接听时没把响铃期间攒的候选搬到会话上 —— 候选会烂在来电记录里。
       这是「被叫侧」最关键的一步，此前完全没有断言覆盖。 */
    "D56 通话候选：接听时不把响铃期间攒的候选搬到会话上",
    `    if (incomingOffer?.pendingCandidates?.length) {
      callSession.pendingCandidates = incomingOffer.pendingCandidates;
    }`,
    `    /* DEFECT: 候选留在来电记录里烂掉 */`,
    "接听时把响铃期间攒的候选搬到会话上",
  ],
  [
    /* 后果不是「先显示个残缺文件」，而是解密直接失败、文件永久丢失。
       期望文案要跟着断言的真实措辞走 —— 断言改名而这里没同步的话，
       失败行明明出现了也会被判成「没抓到」。 */
    "D52 收文件：分片没到齐就拼（解密失败、文件丢失）",
    `    if (transfer.got === transfer.meta.n) await assembleIncomingFile(transfer);`,
    `    await assembleIncomingFile(transfer);`,
    "分片没到齐时先不动作",
  ],
  [
    "D53 收文件：分片到齐了也不拼（文件永远收不到）",
    `    if (transfer.got === transfer.meta.n) await assembleIncomingFile(transfer);`,
    `    if (false) await assembleIncomingFile(transfer);`,
    "分片到齐后文件落进会话",
  ],
  [
    /* 目标串故意停在 showToast( 之前、不吃后面的模板字符串：
       替换成 `if (false) showToast(` 后，剩下的模板串正好把调用补完。 */
    "D54 收文件：收到了但不提示",
    `  persistConversations();\n  showToast(`,
    `  persistConversations();\n  if (false) showToast(`,
    "收到文件时提示一声",
  ],

  /* ── 来电预取媒体（2026-09-21 的接听提速改动） ──
     这项优化的收益是「省几百毫秒到两秒」，但代价是**真的点亮了麦克风**。
     所以反向自检要盯的不是「快不快」，而是**该放的时候有没有放** ——
     漏一条路径就是「用户没接电话，麦克风却开着」，比慢严重得多。 */
  [
    "D57 预取：收到来电不预取（优化被做废，接听回到干等 2 秒）",
    `      prefetchIncomingMedia({ audio: true, video: !!incomingOffer.payload.video });`,
    `      /* DEFECT: 不预取 */`,
    "来电响铃时就把媒体探好（等用户点接听才开始就白等了）",
  ],
  [
    /* 拒接是最容易漏的一条：用户没接电话，却留着一路开着的麦克风。
       目标串带上前一行的注释，保证唯一。 */
    "D58 预取：拒接后不放掉设备（麦克风一直亮）",
    `  stopRingtone();\n  /* 拒接 = 这通电话没打成，预取的设备必须当场放掉 */\n  dropPrefetchedStream();`,
    `  stopRingtone();`,
    "拒接后放掉预取的设备（否则麦克风一直亮着）",
  ],
  [
    "D59 预取：接听时不复用、仍现取（等于没优化）",
    `    localStream = await acquireLocalStream({ audio: true, video: !!payload.video });`,
    `    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: !!payload.video });`,
    "接听复用预取的流（不再开一次设备，这才是提速的来源）",
  ],
  [
    "D60 预取：对方取消后不放掉设备（麦克风一直亮）",
    `        stopRingtone();\n        /* 对方在我们接听前取消了 —— 同一类漏点，设备要放掉 */\n        dropPrefetchedStream();`,
    `        stopRingtone();`,
    "对方取消后放掉预取的设备",
  ],
  [
    /* 授权时机：未授权就 getUserMedia，会在「还在响铃、用户还没决定接不接」
       时弹权限框 —— 时机不对，还会被顺手拒绝、把正常接听一起堵死。
       目标串含前缀（缩进 + 行首赋值）保证唯一。 */
    "D61 预取：不看授权状态就开设备（响铃期间弹权限框）",
    `    const perm = await queryMediaPermission(!!constraints.video);\n    if (perm !== "granted") return null;    // prompt / denied / unknown 都等用户点接听再取`,
    `    /* DEFECT: 不看授权状态 */`,
    "未授权时不预取（不在响铃期间弹权限框打扰用户）",
  ],
  [
    /* 跳过预取之后**接听仍必须能取到流** —— 提速方案不能连可用性一起废掉。
       ⚠️ 缺陷要打在**兜底那条路**上（`return getUserMedia`），不是复用分支：
       只删复用分支时后面还有现取兜底，流照样拿得到，断言当然不红
       （实测就是这么「没抓到」的 —— 是缺陷造得不够狠，不是断言无效）。 */
    "D62 预取：跳过预取后连接听也取不到流（可用性被废）",
    `  dropPrefetchedStream();\n  const stream = await navigator.mediaDevices.getUserMedia(withPreferredDevices(constraints));\n  rememberMediaGranted(key);\n  rememberMediaDevices(stream);\n  return stream;`,
    `  dropPrefetchedStream();\n  return null;`,
    "未授权时接听照常能取到流（只是退化成现取，不影响可用性）",
  ],
  [
    /* Safari / Firefox / 微信内置浏览器（WKWebView）按 name 查媒体权限会抛错。
       没有 mediaGrantedBefore() 兜底的话，这些浏览器上预取永不启动 ——
       **提速优化在 iOS/微信里等于白改**，而那两处恰恰最需要它。
       ⚠️ 锚点写的是 `mediaGrantedBefore()`（不是内存里的 mediaGrantedOnce）——
       这个函数在 #3 之后改过：内存变量刷新即归零，兜底必须走持久化那份。
       锚点没跟着改的话这条注入会一直「没匹配到目标代码」，
       被误读成「断言写坏了」，实际是**注入目标过期**。 */
    "D63 预取：权限 API 抛错时不给兜底（iOS/微信上提速失效）",
    `    const remembered = mediaGrantedBefore();\n    if (!remembered) return "unknown";`,
    `    return "unknown";`,
    "权限 API 不可用但已授权过时仍预取（否则 iOS/微信上提速完全失效）",
  ],
  [
    /* ⚠️ 这个缺陷是**实测抓到过的真泄漏**（不是假想）：
       判据只看 `prefetchedFor` 时，同类型来电连着来两次，第二次会把它设成
       同一个值，于是第一次那一枪晚到的流被误判成「有效」存进槽位，
       等第二次的流到达再覆盖它 —— **第一路再没人 stop，麦克风一直亮**。
       实测：两路流全活着（期望只有 1 路）。改成世代号判据后才对。 */
    "D64 预取：晚到的结果只看类型不看世代（同类型连打两次泄漏一路流）",
    `      if (myGen !== prefetchGen) { stopStream(stream); return null; }`,
    `      if (prefetchedFor !== key) { stopStream(stream); return null; }`,
    "同类型来电连着来两次时，前一次的预取流不漏（麦克风不会一直亮）",
  ],
  [
    /* 作废时不自增世代号 —— 在途的那一枪永远不会失效，等价于上一个缺陷。 */
    "D65 预取：作废时不推进世代号（在途的预取永远不作废）",
    `  prefetchGen += 1;`,
    `  /* DEFECT: 不推进世代号 */`,
    "同类型来电连着来两次时，前一次的预取流不漏（麦克风不会一直亮）",
  ],
  /* 同一通「没打成的电话」有好几种收场信号，每条路径都要记得放设备。
     这条打的是**异常收场**那条：对方在接听前直接掉线（发不出 call-end），
     我们只能从 presence(offline) 知道 —— 最容易漏的就是它。 */
  [
    "D66 预取：对方在接听前掉线时不放掉设备（麦克风一直亮）",
    `          dropPrefetchedStream();\n          showToast("对方已离线，来电已取消");`,
    `          showToast("对方已离线，来电已取消");`,
    "对方在接听前掉线时，预取的设备也要放掉（麦克风不会一直亮）",
  ],
  /* ⚠️ 主叫侧：守卫是同步的（`if (callSession)`），而 callSession 要等
     getUserMedia 返回才建起来 —— 这中间的第二次点击两道守卫都没生效。
     `pendingLocalStream` 又被第二路覆盖，第一路从此没人 stop。
     双击呼叫按钮在手机上非常常见（手指连点）。 */
  [
    "D67 主叫：startCall 没有在途锁（双击呼叫泄漏一路设备）",
    `  if (callSetupInFlight) return;\n  if (!relay || !relay.isConnected())`,
    `  if (!relay || !relay.isConnected())`,
    "双击呼叫按钮不会开出两路设备（同时只允许一路）",
  ],
  [
    "D68 被叫：acceptIncomingCall 没有在途锁（连点接听泄漏一路设备）",
    `  if (callSetupInFlight) return;\n  callSetupInFlight = true;\n  const { from, payload } = incomingOffer;`,
    `  const { from, payload } = incomingOffer;`,
    "连点「接听」也只开一路设备",
  ],
  [
    /* 用户实际反馈的 bug：手机（被叫）中途开摄像头，电脑端看不到画面。
       根因是 answer 把视频 m-line 降级成 recvonly 后锁死 ——
       回退成「createAnswer 之前不改方向」就该被断言抓住。 */
    "D69 被叫：createAnswer 前没有把视频方向写回 sendrecv（对方永远看不到画面）",
    `    if (!callSession?.video) {\n      try {\n        const tx = findNegotiatedVideoTransceiver(pc);`,
    `    if (false) {\n      try {\n        const tx = findNegotiatedVideoTransceiver(pc);`,
    "被叫的 answer 里视频方向是 sendrecv（recvonly 会让画面永远发不出去）",
  ],
  [
    /* 被叫预占出来的那条永远进不了 SDP，只会变成 mid:null 的孤儿 ——
       它排在 getTransceivers() 前面，会把「找 video transceiver」的查找带偏。 */
    "D70 被叫：预占了 video transceiver（产生进不了 SDP 的孤儿，带偏查找）",
    `    pc = createPC(from, !!payload.video);`,
    `    pc = createPC(from, !!payload.video, true);`,
    "被叫不预占 video transceiver（预占的永远是进不了 SDP 的孤儿）",
  ],
  [
    /* ⚠️ 这条缺陷**不能**只改查找方式 —— 实测抓不到，是无效注入。
      原因：被叫在正确代码下**不预占**，列表里一条孤儿都没有，
      于是「认 mid 非空」和「蛮力 find」选出的是同一条，两种写法完全等价。
      （怪圈在于：孤儿的来源正是被叫预占，而那已经被 D70 覆盖了；
        单独破坏查找方式而不制造孤儿，等于没破坏任何东西。）
      → 换成等价但独立的注入：replaceTrack 压根不调用。
      它验证的是断言判据「轨道真的落在已协商那条上」是否活着，
      而不是「有没有个 sender 变量」这种形同虚设的东西。 */
    "D71 中途开摄像头：拿到 sender 却不 replaceTrack（画面发不出去）",
    `    if (sender) {\n      try { await sender.replaceTrack(track); }`,
    `    if (false) {\n      try { await sender.replaceTrack(track); }`,
    "中途开摄像头时，轨道换到已协商的 transceiver 上（换到孤儿上对方收不到）",
  ],
  [
    /* 用户反馈的另一半：「对方开了摄像头，我这边看不到画面」。
       旧写法对整个 srcObject 赋值 —— video 先到（replaceTrack 的轨不带 stream）
       → 追加进容器；audio 后到（带 streams[0]）→ **一句覆盖把 video 抹掉**。
       症状最难查：帧一直在解码，元素里却没有那条轨（黑屏）。
       还原成旧写法则必须被断言抓到。 */
    "D72 ontrack 整体覆盖 srcObject（后到的 audio 把先到的 video 抹掉）",
    `    const incoming = event.streams?.[0];\n    const arriving = incoming ? incoming.getTracks() : (event.track ? [event.track] : []);\n    for (const track of arriving) {\n      if (!track) continue;\n      /* 按 kind 选目标元素：音频 → audio，视频 → video。
         ⚠️ \`event.streams[0]\` 可能同时带着音+视两条轨（都是 addTrack 挂的
         那种情况），所以**逐轨**判断，不能按整条 stream 判断。 */
      const target = track.kind === "audio" ? remoteAudio : remote;\n      if (!target) continue;\n      let stream = target.srcObject;\n      if (!(stream instanceof MediaStream)) {\n        stream = new MediaStream();\n        target.srcObject = stream;\n      }\n      if (!stream.getTracks().some((t) => t.id === track.id)) stream.addTrack(track);\n    }`,
    `    const incoming = event.streams?.[0];\n    if (incoming) {\n      remote.srcObject = incoming;\n      return;\n    }\n    if (event.track) {\n      if (!(remote.srcObject instanceof MediaStream)) remote.srcObject = new MediaStream();\n      remote.srcObject.addTrack(event.track);\n    }`,
    "对端先来 video（无 stream）再来 audio（带 stream）时，视频不被抹掉",
  ],
  [
    /* ⭐ #1 的核心缺陷：音频不分流，全挂到 <video> 上。
       这正是用户报的「语音通话能接通、就是没声音；一开摄像头声音就来了」。
       去掉 kind 分流后，音频会落回 video 元素 —— 那条断言必须变红。 */
    "D72b ontrack 不按 kind 分流（音频挂回 video 元素 → 语音通话没声音）",
    `      const target = track.kind === "audio" ? remoteAudio : remote;`,
    `      const target = remote;`,
    "音频被分流到独立的 #call-remote-audio 元素",
  ],
  [
    /* 幂等性单独也要能抓到：去掉 track.id 的去重判断，
       浏览器对同一轨重复触发时就会挂两遍（播放可能异常）。
       ⚠️ 目标串必须带足后文 —— 只写 `for (const track of arriving)` 那两行
       在源码里出现多次的话，`String.replace` 只会替换**第一处**，
       缺陷可能注到不相干的地方（见 PITFALLS E34）。 */
    "D73 ontrack 去掉 track.id 去重（同一轨重复上报挂两遍）",
    `      if (!stream.getTracks().some((t) => t.id === track.id)) stream.addTrack(track);\n    }\n    /* 画面刚到的那一刻就要把这层收掉`,
    `      stream.addTrack(track);\n    }\n    /* 画面刚到的那一刻就要把这层收掉`,
    "同一条轨重复上报不会重复挂载（幂等）",
  ],
  [
    /* 语音通话中途对方开摄像头 → 画面全屏了，但头像 + 名字还压在
       **对方人脸的位置**（绝对定位叠在视频之上，默认 top:16vh，
       手机横屏 top:16px，都正好挡脸）。
       这条路径上除了 ontrack 没有别的同步点会跑到 —— 去掉那次调用就复现。 */
    "D74 ontrack 里不同步挡脸层（语音通话中途来画面时头像压在人脸上）",
    `    /* 画面刚到的那一刻就要把这层收掉 —— 尤其「语音通话中途对方开摄像头」\n       这条路径上，除了这里没有别的同步点会跑到。\n       别等 syncCallButtons（它在开关摄像头/接通时才调）。 */\n    syncCallFaceLayer();\n    /* 必须显式 play()`,
    `    /* 必须显式 play()`,
    "对端中途开摄像头后，头像与名字让开（别挡住对方的脸）",
  ],
  [
    /* 整个「让开」的规则不存在 —— 回到改动前：这层从来没有被控制过。 */
    "D75 挡脸层规则完全缺失（头像和名字一直压在远端画面上）",
    `function syncCallFaceLayer() {\n  const overlay = $("#call-overlay");`,
    `function syncCallFaceLayer() {\n  if (true) return;\n  const overlay = $("#call-overlay");`,
    "视频通话收到远端画面后，头像与名字让开",
  ],
  [
    /* 设备被系统夺走（手机来电抢占 / 别的应用抢相机）后，轨留在流里但已 ended。
       记录里最多的形态：按钮停在「关闭摄像头」、点下去是空转。
       这条注入让「按钮只认轨数、不认死活」——正是修复前的行为。 */
    "D76 摄像头按钮把已死的轨当成「还开着」（点了没反应，要按三次）",
    `let tracks = callSession.localStream.getVideoTracks().filter(isLiveTrack);`,
    `let tracks = callSession.localStream.getVideoTracks();`,
    "再点「摄像头」能重新开设备（不是对已死的轨空转）",
  ],
  [
    /* 与 D76 配对：这条单独验证「轨死了要主动把 camOn 复位」。
       只改过滤、不改复位时，camOn 仍停在 true，按钮文案就是错的。 */
    "D77 轨被系统切断后不把 camOn 复位（按钮停在「关闭摄像头」）",
    `function handleLocalVideoTrackEnded(track) {\n  const session = callSession;\n  if (!session) return;`,
    `function handleLocalVideoTrackEnded(track) {\n  const session = callSession;\n  if (!session) return;\n  session.camOn = true;\n  if (session) return;`,
    "轨被系统切断后，camOn 跟着复位（按钮别停在「关闭摄像头」）",
  ],
  [
    /* ⚠️ 本地轨的 onended 监听有**两个挂载点**，缺任一个都会漏：
         · 会话建立时（主叫/被叫各一处，通话一开始就带视频的情况）
         · 中途开摄像头时（新取的那一路，**20i 用例走的正是这条**）
       第一版注入的是「会话建立」那处 → **没抓到**，因为 20i 用的轨是
       按钮路径取的，监听挂在另一处，注入落在了被测路径**旁边**。
       → 与「缺陷造得不够狠」同源：**注入必须落在被测代码路径上**。

       注入方式是「整行删掉」——把 watchLocalTrackEnded(track) 那行换成
       一个空操作。⚠️ 第一版只替换了注释的开头，结果注释后半截变成裸代码
       → 整个文件语法错，连初始化都跑不起来（断言全红但**不是**因为
       被测行为，而是文件根本没加载）。**注入后必须确认文件仍能解析。** */
    "D78 中途开摄像头的新轨不挂 onended（真机上设备被夺走时毫无反应）",
    `    watchLocalTrackEnded(track);\n    /* ⚠️ 必须用 findNegotiatedVideoTransceiver`,
    `    /* D78: 监听已移除 */\n    /* ⚠️ 必须用 findNegotiatedVideoTransceiver`,
    "轨被系统切断后，camOn 跟着复位（按钮别停在「关闭摄像头」）",
  ],

  /* ── 前后摄像头切换（20j）──────────────────────────────────────
     这一组的每一颗都对应「切换看起来成功了，其实什么也没发生」的一种成因。
     切换是本项目最容易写出**静默失效**的功能：本地小窗有画面、
     按钮有反馈、控制台干干净净，但对端一帧新东西都收不到。 */
  [
    "D79 切换摄像头：照搬 callStreamConstraints（带上记住的 deviceId，朝向被压过去）",
    `    nextStream = await navigator.mediaDevices.getUserMedia({\n      video: { facingMode: { ideal: preferred } },\n    });`,
    `    nextStream = await navigator.mediaDevices.getUserMedia(callStreamConstraints(true));`,
    "请求的朝向是后置（environment）",
  ],
  [
    "D80 切换摄像头：改用 applyConstraints（软约束，设备根本不换）",
    `    nextStream = await navigator.mediaDevices.getUserMedia({\n      video: { facingMode: { ideal: preferred } },\n    });`,
    `    await oldTracks[0].applyConstraints({ facingMode: { ideal: preferred } });\n    nextStream = session.localStream;`,
    "切换真的重新调了 getUserMedia",
  ],
  [
    /* ⚠️ 期望文案要指向**真的会因此变红**的那条：
       「localStream 里只剩一条 video 轨」查的是**流里的轨数**，
       它由「有没有 removeTrack」决定（那已由 D82 覆盖）。
       少了 stop() 时流里照样只有一条 —— 变红的是「没有残留活着的流」。
       第一版期望写成前者，于是 D81「没抓到」，看起来像断言无效，
       实际是**两条缺陷的失效面不同**、期望配错了。 */
    "D81 切换摄像头：不释放旧设备（摄像头指示灯一直亮、移动端两摄像头互斥）",
    `  oldTracks.forEach((track) => { try { track.stop(); } catch { } });`,
    `  /* D81: 旧设备没有 stop() */`,
    "没有残留活着的流",
  ],
  [
    "D82 切换摄像头：忘了把旧轨从 localStream 摘掉（流里越积越多）",
    `  oldTracks.forEach((track) => {\n    try { session.localStream.removeTrack(track); } catch { }\n  });`,
    `  /* D82: 旧轨没有摘 */`,
    "localStream 里只剩一条 video 轨",
  ],
  [
    /* ⚠️ 这里原本注的是「用 naive 查找命中 mid:null 的孤儿 transceiver」，
       实测**抓不到**，而且核对后确认它在本项目架构下**根本不可达**：
       孤儿只由「主叫语音通话预占」产生（createPC(…, preallocVideo=true)），
       而语音通话里没有 video 轨，switchCamera 一开始就 return false 了；
       视频通话两边都不预占（注释里写明了理由），列表里压根没有孤儿。
       所以那条注入是**假想缺陷**，不是断言无效。
       换成一条真实会犯、且后果更重的错：**没按 kind 过滤 sender** ——
       取到列表里第一条的 sender（audio 那条）就把视频轨 replaceTrack 上去，
       于是视频没切过去，还把音频轨顶掉了（通话直接没声音）。
       它同时验证断言判据「换到的是**video**那条」是否真的在验 video。 */
    "D83 切换摄像头：不按 kind 过滤 sender（把 video 轨换到 audio 通道上）",
    `  const sender = findNegotiatedVideoTransceiver(session.pc)?.sender;`,
    `  const sender = (session.pc?.getTransceivers?.() || [])[0]?.sender;`,
    /* ⚠️ 期望文案是「轨身份变了」那条，不是「挂在已协商的 transceiver 上」那条 ——
       后者在 D83 下**仍然通过**（video transceiver 上本来就挂着旧轨，
       mid 也非空），它验不出「换错通道」。这正是加身份断言的原因；
       期望文案必须指向真正会变红的那一条，否则会误报「断言形同虚设」。 */
    "换上去的是**新**轨",
  ],
  [
    "D84 切换摄像头：切换后不更新朝向（会话与本机都停在旧的）",
    `  try { localStorage.setItem(CAM_FACING_KEY, preferred); } catch { }`,
    `  /* D84: 朝向没有落盘 */`,
    "本机偏好也存了（下次开摄像头直接用上次那颗）",
  ],
  [
    "D85 切换按钮：不看设备数（只有一颗摄像头时也显示，点了毫无反应）",
    `    switchBtn.hidden = !(callSession?.multiCam && hasVideo && camOn);`,
    `    switchBtn.hidden = !(hasVideo && camOn);`,
    "只有一颗摄像头时，切换按钮保持隐藏",
  ],
  [
    "D86 切换按钮：异步探完不重绘（按钮永远不出现 = 功能等于不存在）",
    `      sessionAtProbe.multiCam = n >= 2;`,
    `      sessionAtProbe.multiCam = n >= 2;\n      return; /* D86: 探完不重绘 */`,
    "有两颗摄像头时，切换按钮会显示出来",
  ],
  [
    "D87 切换按钮：在途锁不在 finally 里释放（中途抛错后按钮永久点不动）",
    `    camSwitchInFlight = false;`,
    `    /* D87: 锁没有释放 */`,
    "再切一次请求的是前置（user）",
  ],
  /* ── 麦克风被夺走（本轮新增）──
     ⚠️ 这一组的期望文案**逐条核对过「注入后到底哪条会变红」**：
     D88~D93 会让多条断言同时红，这里写的是**设计上要守的那一条**。
     若注入后报「没抓到」，先看实际红在哪条，再回填期望 —— 别凭直觉写。 */
  [
    "D88 麦克风被夺走：不提示（用户永远不知道对方听不见他说话）",
    `    showCallNotice("对方听不到你的声音了（麦克风被其他应用占用或已断开）", {
      actionLabel: "重新连接麦克风",
      onAction: () => recoverLocalAudio(),
    });`,
    `    /* D88: 什么都不提示 */`,
    "麦克风被夺走后弹出**常驻**提示条",
  ],
  [
    "D89 麦克风被夺走：用 toast 代替常驻提示（2.6 秒一闪而过，等于没说）",
    `    showCallNotice("对方听不到你的声音了（麦克风被其他应用占用或已断开）", {
      actionLabel: "重新连接麦克风",
      onAction: () => recoverLocalAudio(),
    });`,
    `    showToast("麦克风已断开");`,
    "麦克风被夺走后弹出**常驻**提示条",
  ],
  [
    "D90 麦克风被夺走：不给「重新连接」动作（用户只能挂断重拨）",
    `    showCallNotice("对方听不到你的声音了（麦克风被其他应用占用或已断开）", {
      actionLabel: "重新连接麦克风",
      onAction: () => recoverLocalAudio(),
    });`,
    `    showCallNotice("对方听不到你的声音了（麦克风被其他应用占用或已断开）");`,
    "提示条上给了「能照做的动作」",
  ],
  [
    "D91 麦克风被夺走：不通知对端停发（对端继续等那一帧永远不来的声音）",
    `    try { findNegotiatedAudioTransceiver(session.pc)?.sender?.replaceTrack(null); }
    catch { /* 失败也不影响本地状态与提示 */ }`,
    `    /* D91: 不通知对端 */`,
    "对端被通知停止等这一路",
  ],
  [
    "D92 麦克风被夺走：只认 ended、不认 muted（Safari/iOS 系统来电整类漏掉）",
    `  track.onmute = () => {
      /* muted 之后轨还在（readyState 仍可能是 live）—— 走到同一个处理里，
         由 isUsableAudioTrack 去判它还算不算可用。 */
      if (!isUsableAudioTrack(track)) handleLocalAudioTrackEnded(track);
    };`,
    `  track.onmute = null; /* D92: 不处理 muted */`,
    "轨只是被 muted（readyState 仍 live）时也要提示",
  ],
  [
    "D93 麦克风被夺走：静音按钮继续假装能用（用户反复点一个没用的按钮）",
    `    const audioBroken = audioTracks.length > 0 && !hasAudio;`,
    `    const audioBroken = false; /* D93: 不认「麦克风不可用」 */`,
    "静音按钮明说不可用",
  ],
  [
    "D94 重连麦克风：照搬 callStreamConstraints（带上记住的 deviceId，取不到被占用的那台）",
    `    nextStream = await navigator.mediaDevices.getUserMedia({ audio: true });`,
    `    nextStream = await navigator.mediaDevices.getUserMedia(withPreferredDevices({ audio: true }));`,
    /* ⚠️ 期望文案必须指向**真正会红**的那条。
       这条缺陷改了之后，`getUserMedia` 照样被调用一次 ——
       「重连真的重新取了一路麦克风」**依然通过**。
       红的是新加的那条「不带 deviceId」。
       （老写法写的是前面那条，于是缺陷明明注进去了、红行也出来了，
        却报「没抓到（断言形同虚设）」—— 判据细则骗人。） */
    "重连**不带 deviceId**",
  ],
  [
    "D95 重连麦克风：改用 applyConstraints（对死轨空转，声音永远回不来）",
    `    nextStream = await navigator.mediaDevices.getUserMedia({ audio: true });`,
    `    nextStream = { getAudioTracks: () => (session.localStream?.getAudioTracks?.() || []), getTracks: () => [], };`,
    "重连真的重新取了一路麦克风",
  ],
  [
    "D96 重连麦克风：顺手把摄像头也重取一遍（打断正在用的画面）",
    `    nextStream = await navigator.mediaDevices.getUserMedia({ audio: true });`,
    `    nextStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });`,
    "重连只请求麦克风，没有连摄像头一起重取",
  ],
  [
    "D97 重连麦克风：误用视频版查找函数（麦克风换到 video 通道上）",
    /* ⚠️ 老注入写的是 `getTransceivers()[0]?.sender`，**真实不可达**：
       视频通话里 `localStream.getTracks()` 的顺序是 audio 在前
       （getUserMedia 返回的流按 audio 先入），`pc.addTrack` 也按这个顺序建
       transceiver，所以 `[0]` **恰好就是** audio 那条 —— 缺陷版与正确版
       命中同一条通道，没有任何断言变红，被误报成「断言形同虚设」。
       （PITFALLS E53：注入点必须真实可达。）
       换成「照抄视频版的函数名」——这是最容易犯、也确实会出错的写法：
       它只找 video 通道，于是新麦克风被 replaceTrack 到视频 sender 上，
       音频 sender 仍是死轨 → 对方永远听不到。 */
    `  const sender = findNegotiatedAudioTransceiver(session.pc)?.sender;`,
    `  const sender = findNegotiatedVideoTransceiver(session.pc)?.sender;`,
    "换上去的确实是**音频**轨（不是错换到视频通道上）",
  ],
  [
    "D98 重连麦克风：新轨不挂「被夺走」监听（再被夺走时毫无反应）",
    `  watchLocalTrackEnded(nextTrack);

  const sender = findNegotiatedAudioTransceiver(session.pc)?.sender;`,
    `  /* D98: 监听已移除 */

  const sender = findNegotiatedAudioTransceiver(session.pc)?.sender;`,
    /* ⚠️ 期望文案换成**专为这条缺陷加的**那条。
       老文案「重连后静音按钮恢复正常」验的是别的事（按钮状态），
       这条缺陷改的是「新轨挂没挂监听」—— 按钮照样恢复，
       于是红行不在期望的那条上，误报「没抓到」。 */
    "重连出来的新轨也挂了「被夺走」监听",
  ],
  [
    "D99 重连麦克风：在途锁不在 finally 里释放（中途抛错后按钮永久点不动）",
    `      if (session.audioRecovering === task) session.audioRecovering = null;`,
    `      /* D99: 锁没有释放 */`,
    "连点两次「重新连接麦克风」不会重复取两路设备",
  ],
  [
    "D100 提示条：挂断后不复位（下一通电话带着上一通的提示进来）",
    /* ⚠️ 锚点必须**唯一**，否则 `replace` 只替换第一处，缺陷会注到别的地方。
       老锚点「  hideCallNotice(); 换行 }」在 app.js 里出现 **2 次**
       （`recoverLocalAudioInner` 开头那条分支 + `teardownCall` 结尾），
       实测注进了前者 —— teardownCall 一个字节都没动，
       于是「挂断后提示条仍留着」这个场景压根没被制造出来，
       而断言报的是「断言形同虚设」，完全指错了方向。
       这里改用 teardownCall **独有**的前后文。 */
    `  hideCallNotice();
}
/**
 * 结束当前通话。`,
    `  /* D100: 提示条不复位（teardownCall 里不再收掉它） */
}
/**
 * 结束当前通话。`,
    "提示条还挂着时挂断",
  ],
];

/* 只验证改动到的那几条，不必每次把全部缺陷跑一遍（每条都要起一次
   verify-event-ui，全量跑一次好几分钟）。
   用法：HABITAT_DEFECTS_FILTER=D6 node verify-event-ui-defects.js
   筛选的是**名称**，支持正则；不设就照旧全量跑。 */
const filter = process.env.HABITAT_DEFECTS_FILTER || "";
const selected = filter
  ? DEFECTS.filter(([name]) => new RegExp(filter, "i").test(name))
  : DEFECTS;

if (filter && selected.length === 0) {
  console.log(`筛选 "${filter}" 没有匹配到任何缺陷 —— 检查名称是否写对；`
    + `现有名称：${DEFECTS.map(([n]) => n.split(" ")[0]).join(", ")}`);
  process.exit(1);
}
if (filter) console.log(`只跑匹配 "${filter}" 的 ${selected.length} 条（共 ${DEFECTS.length} 条）`);

let caught = 0;
let missed = 0;

for (const [name, target, replacement, expect] of selected) {
  if (!original.includes(target)) {
    missed += 1;
    console.log(`\n● ${name}\n   ! 没匹配到目标代码，注入失败（断言措辞或源码变了？）`);
    continue;
  }
  /* ⚠️ 目标串必须**唯一**：`String.replace` 只替换第一处。
     目标串在多处出现时，缺陷会注到一个完全不相关的地方 ——
     注入"成功"、跑完不报错，但断言当然不红，看起来像「断言形同虚设」，
     实际是**缺陷压根没注到该注的地方**。
     实测：D2 的 `dot.className = "link-indicator is-connecting"` 在
     app.js 里出现两次（一次在 isConnecting 分支、一次在 onReconnecting
     里），缺陷注进了前者；D8 的来电守卫出现三次，注进了计时器收尾处。
     两条都因此长期报「没抓到」，被误判成断言无效。
     这里直接挡住：多次出现就报出来，逼着把目标串写长一点（带上前后文）。 */
  const occurrences = original.split(target).length - 1;
  if (occurrences > 1) {
    missed += 1;
    console.log(`\n● ${name}\n   ! 目标串在 app.js 里出现了 ${occurrences} 次 —— `
      + `replace 只会替换第一处，缺陷会注错地方。把目标串写长一点（带上前后文）`);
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
  /* ⚠️ 没抓到时要能看出**到底哪几条红了**。
     只打前 4 条会骗人：一个缺陷往往连带打红十几条（后续场景全被带崩），
     而真正该红的那条可能排在第 5 位之后 —— 看上去像「断言形同虚设」，
     实际是**期望文案没对准真正会红的那条**。
     HABITAT_DEFECTS_DEBUG=1 时把全部红行打出来。 */
  const dump = process.env.HABITAT_DEFECTS_DEBUG && (hit ? failedLines : failedLines);
  (dump || failedLines.slice(0, 4)).forEach((l) => console.log(`     ${l}`));
  if (dump) console.log(`     ↑ 共 ${failedLines.length} 条红行；期望文案="${expect}"`);
}

try { fs.unlinkSync(PATCHED); } catch {}

/* 收尾自检：本脚本从头到尾不该碰过仓库里的 app.js。
   判据落在实际内容哈希上，不落在「我有没有调还原函数」这种标志位上。 */
const appHashAfter = sha(fs.readFileSync(APP, "utf8"));
const untouched = appHashAfter === appHashBefore;

console.log(`\n──────────────────────────────`);
console.log(`抓到 ${caught} / ${selected.length} 个缺陷`
  + (filter ? `（筛选 "${filter}"，全量共 ${DEFECTS.length} 条）` : ""));
console.log(`仓库 app.js 未被改动: ${untouched ? "是" : "★ 否 —— 请 git checkout 恢复！"}`);
process.exit(missed === 0 && untouched ? 0 : 1);

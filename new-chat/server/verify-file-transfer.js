/**
 * 附件传输 + 通话计时器 专项验证
 *
 * 背景：附件之前只写本机保险库，一个字节都没上网，
 * 表现就是「自己看得到、对方永远收不到」。
 * 通话则是接通后没撤掉「无人接听」计时器，满 45 秒把自己掐断。
 *
 * 这套断言分三层：
 *   1. 真实密码学往返 —— 证明分片方案本身能还原出原始字节
 *   2. 源码结构 —— 证明各层都接上了（客户端 / 中继 / 服务端）
 *   3. 边界 —— 分片大小不超服务端上限、base64 不爆栈
 */
const fs = require("fs");
const path = require("path");
const nodeCrypto = require("crypto").webcrypto;
const randomBytes = require("crypto").randomBytes;

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  if (ok) { pass += 1; console.log(`   ✓ ${name}`); }
  else { fail += 1; console.log(`   ✗ ${name}${detail ? `  ${detail}` : ""}`); }
};

const root = __dirname;
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const appSrc = read("public/app.js");
const clientSrc = read("public/relay-client.js");
const relaySrc = read("src/relay.js");
const configSrc = read("src/config.js");

/* 从源码里读出常量，避免测试和实现各写一份数字。
   注意要吃掉整个表达式（`128 * 1024`），只抓第一段数字会得到 128，
   分片数直接差三个数量级 —— 这个坑我自己就踩了。 */
const numConst = (src, name) => {
  const m = src.match(new RegExp(`const ${name}\\s*=\\s*([0-9_\\s*+-]+?)\\s*;`));
  if (!m) return null;
  const expr = m[1].replace(/_/g, "");
  if (!/^[0-9\s*+-]+$/.test(expr)) return null;
  return Function(`"use strict"; return (${expr});`)();
};
const FILE_CHUNK_BYTES = numConst(appSrc, "FILE_CHUNK_BYTES");
/* config.js 里是对象属性（带 num() 兜底），不是 `const X =` 声明，得单独抓 */
const MAX_FILE_CHUNK_BYTES = (() => {
  const m = configSrc.match(/MAX_FILE_CHUNK_BYTES:\s*num\([^,]+,\s*([0-9_ *+-]+?)\s*\)/);
  if (!m) return null;
  return Function(`"use strict"; return (${m[1].replace(/_/g, "")});` )();
})();

(async () => {
  console.log("\n═══ 附件传输与通话计时器验证 ═══\n");

  /* ══ 一、分片方案的密码学往返（真跑一遍） ══ */
  console.log("1. 分片加解密往返（Node WebCrypto 实测）");

  async function roundTrip(sizeBytes) {
    const a = await nodeCrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    const b = await nodeCrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    const importPub = (raw) => nodeCrypto.subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const derive = (priv, pub) =>
      nodeCrypto.subtle.deriveKey({ name: "ECDH", public: pub }, priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const secretA = await derive(a.privateKey, await importPub(await nodeCrypto.subtle.exportKey("raw", b.publicKey)));
    const secretB = await derive(b.privateKey, await importPub(await nodeCrypto.subtle.exportKey("raw", a.publicKey)));

    /* getRandomValues 单次上限 64KB，大文件测试数据得用 randomBytes */
    const data = new Uint8Array(randomBytes(sizeBytes));
    const iv = nodeCrypto.getRandomValues(new Uint8Array(12));
    const cipher = await nodeCrypto.subtle.encrypt({ name: "AES-GCM", iv }, secretA, data);

    /* —— 完全照搬前端 transferFileTo 的切法 —— */
    const total = Math.max(1, Math.ceil(cipher.byteLength / FILE_CHUNK_BYTES));
    const chunks = [];
    let maxB64 = 0;
    for (let i = 0; i < total; i += 1) {
      const slice = cipher.slice(i * FILE_CHUNK_BYTES, (i + 1) * FILE_CHUNK_BYTES);
      const b64 = Buffer.from(slice).toString("base64");
      maxB64 = Math.max(maxB64, Buffer.byteLength(b64));
      chunks.push(b64);
    }

    /* —— 完全照搬前端 assembleIncomingFile 的拼法 —— */
    const parts = chunks.map((c) => Uint8Array.from(Buffer.from(c, "base64")));
    const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) { joined.set(part, offset); offset += part.length; }

    const plain = await nodeCrypto.subtle.decrypt({ name: "AES-GCM", iv }, secretB, joined);
    const same = Buffer.from(plain).equals(Buffer.from(data));
    return { same, total, maxB64, cipherLen: cipher.byteLength };
  }

  {
    const small = await roundTrip(1 * 1024);
    check("小文件（1KB）单分片还原一致", small.same && small.total === 1, `分片数=${small.total}`);

    const mid = await roundTrip(200 * 1024);
    check("跨分片文件（200KB）还原一致", mid.same && mid.total === 2, `分片数=${mid.total}`);

    /* 分片数不写死：密文比原文多 16 字节 GCM 认证标签，
       1MB 原文 → 1048592 字节密文 → 9 片而不是 8 片。 */
    const big = await roundTrip(1024 * 1024);
    check("1MB 文件（多分片）还原一致", big.same && big.total >= 8, `分片数=${big.total}`);

    /* 这条最关键：先整体 base64 再切字符串，切出来的片段不是合法 base64，
       对端 atob 会直接抛错。用「分片各自独立编码」才能过。 */
    check("每个分片都是独立合法的 base64（不是切字符串）",
      /cipher\.slice\([^)]*\)\s*;?[\s\S]{0,120}b64encode\(slice\)/.test(appSrc)
      || /b64encode\(slice\)/.test(appSrc), "");

    check(`分片 base64 未超服务端上限（实测 ${big.maxB64}B < ${MAX_FILE_CHUNK_BYTES}B）`,
      big.maxB64 < MAX_FILE_CHUNK_BYTES, `实测最大 ${big.maxB64}`);
  }

  /* ══ 二、base64 编码不能爆栈 ══ */
  console.log("\n2. 大输入 base64 编码");

  /* 直接从 app.js 里抠出 b64encode 来跑，测的是**真实实现**不是复刻 */
  {
    const m = appSrc.match(/const b64encode = \(buffer\) => \{[\s\S]*?\n\};/);
    check("app.js 中能定位 b64encode 实现", !!m, "");
    if (m) {
      const b64encode = eval(`(${m[0].replace(/^const b64encode = /, "").replace(/;$/, "")})`);
      let ok = true, err = "";
      try {
        const big = new Uint8Array(randomBytes(300 * 1024));
        const encoded = b64encode(big);
        const decoded = Uint8Array.from(Buffer.from(encoded, "base64"));
        ok = decoded.length === big.length && decoded[123] === big[123];
      } catch (e) { ok = false; err = e.message; }
      check("300KB 输入编码不抛 RangeError 且能还原", ok, err);
      check("b64encode 内部按块拼接（不再一次性 spread）", /STEP|subarray/.test(m[0]), "");
    }
  }

  /* ══ 三、各层接线 ══ */
  console.log("\n3. 端到端接线");

  check("relay-client 提供 sendFileChunk", /sendFileChunk\s*\(to,\s*payload\)/.test(clientSrc), "");
  check("relay-client 会把 file 事件派发出去", /case\s*"file":\s*this\._emit\("file"/.test(clientSrc), "");
  check("relay-client 的 file 事件已注册", /file:\s*\[\]/.test(clientSrc), "");
  check("app.js 订阅了 onFile", /relay\.onFile\(/.test(appSrc), "");
  check("服务端 relay 处理 file 类型", /envelope\.type === "file"/.test(relaySrc), "");
  check("上传后会真的调用传输（不再只存本机）",
    /if \(friend\) await transferFileTo\(friend, file[,)]/.test(appSrc), "");
  check("文件用与消息相同的 E2EE 会话密钥加密",
    /function encryptBytesFor[\s\S]{0,200}ecdhSecrets\.get/.test(appSrc), "");
  check("解密失败会丢密钥并重新协商（可自愈）",
    /function decryptBytesFor[\s\S]{0,600}forgetPeerSecret/.test(appSrc), "");

  /* ══ 四、不能被分片拖垮的地方 ══ */
  console.log("\n4. 服务端保护");

  check("分片有独立限流（不挤占 ICE / 密钥交换窗口）",
    /function allowFileChunk/.test(relaySrc) && /fileWindow/.test(relaySrc), "");
  check("分片超限会返回错误而不是静默丢弃",
    /MAX_FILE_CHUNK_BYTES[\s\S]{0,200}TOO_LARGE/.test(relaySrc), "");
  /* 这是最容易踩的一条：分片进离线队列会把「每用户 100 条」上限挤爆，
     把真正的聊天消息顶掉，而且对端上线后拼不齐照样是废数据。
     做法：截取 file 分支的源码区间，断言它一次 relayMessage 都没调 ——
     只靠「有没有 PEER_OFFLINE」判断是不够的，那只能说明会报错，
     不能说明没入队。 */
  {
    const start = relaySrc.indexOf('envelope.type === "file"');
    const end = relaySrc.indexOf("SIGNAL_TYPES.has");
    const branch = start !== -1 && end > start ? relaySrc.slice(start, end) : "";
    check("能在 relay.js 中定位 file 分支", branch.length > 0, "");
    check("分片**不进**离线队列（分支内没有 relayMessage）",
      branch.length > 0 && !branch.includes("relayMessage("), "");
    check("分片只投递给在线的一端（先查 store.online）",
      branch.includes("store.online.get"), "");
  }
  check("对方离线时如实告知发送方", /PEER_OFFLINE/.test(relaySrc) && /PEER_OFFLINE/.test(appSrc), "");
  check("半途而废的分片会被清理", /pruneStaleTransfers/.test(appSrc) && /TRANSFER_TTL_MS/.test(appSrc), "");

  /* ══ 五、通话计时器 ══ */
  console.log("\n5. 通话计时器");

  /* 接通后必须撤掉 ringTimer —— 不撤的话通话满 45 秒被自己掐断，
     而用户看到的提示是「对方无响应」，完全指错了方向。 */
  {
    const connected = appSrc.match(/connectionState === "connected"\s*\)\s*\{[\s\S]*?\n    \}/);
    check("接通（connected）时清掉 ringTimer",
      !!connected && /clearTimeout\(callSession\.ringTimer\)/.test(connected[0]), "");
    check("接通时也清掉抖动宽限计时器",
      !!connected && /clearTimeout\(callSession\.dropTimer\)/.test(connected[0]), "");
  }
  /* WebRTC 的 disconnected 常常是短暂抖动，立刻拆连接会误挂正常通话。
     ⚠️ 现在宽限期是**按前后台取值**的（后台用 CALL_DROP_GRACE_HIDDEN_MS，
     因为手机浏览器冻结后台页面时状态会假性变 disconnected），
     所以断言「先算出 grace 变量、再拿它做 setTimeout」，而不是写死某个常量。 */
  check("disconnected 走宽限期而不是立即挂断",
    /connectionState === "disconnected"[\s\S]{0,500}?const grace = document\.hidden[\s\S]{0,240}?setTimeout/.test(appSrc), "");
  check("宽限期结束前恢复就不挂断（回调里再判一次状态）",
    /dropTimer = setTimeout\(\(\) => \{[\s\S]{0,300}connectionState !== "connected"/.test(appSrc), "");
  check("拆连接时两个计时器都被清理",
    /if \(callSession\?\.ringTimer\) clearTimeout/.test(appSrc)
    && /if \(callSession\?\.dropTimer\) clearTimeout/.test(appSrc), "");
  check("失败（failed）仍然立即结束", /connectionState === "failed"[\s\S]{0,200}endCall/.test(appSrc), "");

  console.log(`\n═══ 附件与通话验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
  process.exit(fail ? 1 : 0);
})();

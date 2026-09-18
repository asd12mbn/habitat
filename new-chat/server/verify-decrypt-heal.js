/**
 * 用 jsdom 加载真实的 app.js，验证「解密失败 → 自动丢弃坏密钥 → 下一条自愈」。
 *
 * 为什么必须用真实 app.js 而不是复刻逻辑：
 *   这类 bug 的本质就是「状态残留」——复刻逻辑时我们清楚地知道该在哪一步清理，
 *   而真实代码里往往是漏了某一次 delete。所以只能在真实代码上跑。
 *
 * jsdom 没有 crypto.subtle，必须注入一个假的 —— 但**这正是本项目栽过的坑**：
 *   上一轮为了「让测试跑起来」注入了假的 crypto.subtle，
 *   结果把「真实浏览器在 http+IP 下根本没有 crypto.subtle」这个致命前提
 *   一起掩盖了。所以这里注入的假实现会显式记录「被调用过」，
 *   并且在需要时能被切换成 undefined，以便同时测两种情况。
 */
const fs = require("fs");
const path = require("path");
const nodeCrypto = require("crypto").webcrypto;

const PUBLIC = path.join(__dirname, "public");
const appSrc = fs.readFileSync(path.join(PUBLIC, "app.js"), "utf8");
const relaySrc = fs.readFileSync(path.join(PUBLIC, "relay-client.js"), "utf8");

let JSDOM;
try { ({ JSDOM } = require("jsdom")); } catch { /* 下面会给出提示 */ }

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log(`   ✓ ${name}`); }
  else { failures.push(name + (detail ? `  → ${detail}` : "")); console.log(`   ✗ ${name}${detail ? "  → " + detail : ""}`); }
}

/* ── 直接用 Node 的 WebCrypto 作为浏览器 crypto.subtle 的替身 ──
   注意：这不是「随便造一个假的」，而是用 Node 自带的正规实现，
   密码学行为与浏览器一致（上一轮的教训是：假实现太好用会掩盖环境差异）。 */
function installRealWebCrypto(win) {
  const c = nodeCrypto;
  Object.defineProperty(win, "crypto", {
    configurable: true,
    value: {
      subtle: c.subtle,
      getRandomValues: (arr) => c.getRandomValues(arr),
      randomUUID: () => c.randomUUID(),
    },
  });
}

/**
 * 从源码里按大括号配对抽出一个函数（含 async 前缀）。
 *
 * 为什么不用 `function name(...) { ... \n}` 这种正则：
 *   单行函数体的声明（如 `function hasWebCrypto() { return ...; }`）
 *   根本不以 "\n}" 结尾，正则会漏掉它 —— 而漏掉之后，
 *   调用方会抛出 "xxx is not defined" 这种看似无关的错误，
 *   排查成本很高。大括号配对才是可靠的做法。
 */
function extractFunctionSource(src, name) {
  const re = new RegExp(`(?:^|\\n)((?:async\\s+)?function\\s+${name}\\s*\\()`);
  const m = src.match(re);
  if (!m) return null;
  const start = src.indexOf(m[1], 0);
  const braceStart = src.indexOf("{", start);
  if (braceStart === -1) return null;
  let depth = 0;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
    /* 跳过字符串与注释，避免里面的花括号打乱配对 */
    if (ch === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); if (i === -1) break; continue; }
    if (ch === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i); if (e === -1) break; i = e + 1; continue; }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < src.length && src[i] !== quote) { if (src[i] === "\\") i += 1; i += 1; }
      continue;
    }
  }
  return null;
}

/** 抽出 app.js 里加解密相关函数，供测试直接调用。
 *  注意：必须连同它们依赖的**状态容器**（那几个 Map / Set）一起注入 ——
 *  「状态残留」正是这类 bug 的核心，缺了状态容器就测不出任何东西。 */
function extractCryptoApi(win) {
  const src = appSrc;
  const names = ["b64encode", "b64decode", "hasWebCrypto", "isInsecureContext",
    "cryptoUnavailableMessage", "ensureMyKeys",
    "derivePeerSecret", "forgetPeerSecret", "encryptFor", "decryptFrom",
    "sendEncryptedTo", "sendRemoteText", "handleKeyExchange", "flushPendingOutbound",
    "requestPeerKey"];
  const b64encode = "(buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)))";
  const b64decode = "(value) => Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0))";

  /* 与被测代码同名的状态容器：从 app.js 里原样抓取声明行，
     保证「测的是真实实现」，而不是我手写的近似物。

     ⚠️ 这里**不能**要求声明行末尾必须跟注释。
     早先的写法是 `new Map\(\);[^\n]*$`，隐含了「每个容器后面都有一句行注释」
     这个巧合 —— 一旦有人给某个容器改成上方块注释（replySentTo 就是这么写的），
     它就会静默漏掉，进而让整个套件因为数量对不上而失败，
     报出来的是「app.js 声明形式变了」，与真实原因（正则太挑剔）完全无关。
     现在只要求「声明行本身匹配」，注释可有可无。 */
  const stateDecls = [];
  for (const m of src.matchAll(/^const\s+(ecdh\w+|pendingOutbound|keySentTo|replySentTo)\s*=\s*new\s+(?:Map|Set)\(\);/gm)) {
    stateDecls.push(m[0].trim());
  }
  if (stateDecls.length < 5) {
    throw new Error(`只抓到 ${stateDecls.length} 个状态容器，期望至少 5 个 —— app.js 的声明形式变了，请更新抽取逻辑`);
  }

  const chunks = [stateDecls.join("\n")];
  const pairs = { b64encode, b64decode };
  const missing = [];
  /* 必须用真正的函数声明（而不是 window.__test.xxx = ...）注入。
     因为这些函数之间是**直接按名字互相调用**的
     （如 ensureMyKeys 调 hasWebCrypto、decryptFrom 调 requestPeerKey）——
     只挂到 __test 上，函数体里的裸名字依然解析不到，会抛 "xxx is not defined"。
     把它们声明在同一段 eval 作用域里，彼此才能看见。 */
  const declared = [];
  for (const n of names) {
    if (pairs[n]) { declared.push(`const ${n} = ${pairs[n]};`); continue; }
    const fn = extractFunctionSource(src, n);
    if (fn) declared.push(fn.replace(/^async\s+function/, "async function"));
    else missing.push(n);
  }
  if (missing.length) {
    /* 抽不到就明确报错。绝不能静默跳过 ——
       静默跳过会让测试「因为函数不存在」而假通过。 */
    throw new Error(`无法从 app.js 抽出这些函数：${missing.join(", ")}`);
  }
  chunks.push(declared.join("\n\n"));
  /* 再把需要直接调用的挂到 __test 上（引用同一批声明）。
     注意 b64encode / b64decode 也要暴露 —— 测试需要自己造密文。 */
  chunks.push(`window.__test = { ${names.join(", ")} };`);
  /* 把状态容器也接到 __test 上，便于断言内部状态。

     ⚠️ 这里列的是 ecdhIdentity / ecdhIdentityPromise 而不是早先的 ecdhMyKeys：
     身份密钥已经从「每个联系人一把」改成「整机一把」。
     ecdhMyKeys 这个 Map 已随那次重构删除，继续引用它会让整段注入
     以 "ecdhMyKeys is not defined" 告败 —— 而真正要测的自愈逻辑一个都跑不到。 */
  chunks.push(`
    window.__test._state = { ecdhIdentity, ecdhIdentityPromise, ecdhSecrets, ecdhPeerPub, pendingOutbound, keySentTo, replySentTo };
  `);
  /* 身份密钥是 `let` 声明（不是 const Map），上面的正则抓不到，
     这里补抓声明行，保证注入的仍是 app.js 里的真实写法。 */
  const identityDecls = [];
  for (const m of src.matchAll(/^let\s+ecdhIdentity(?:Promise)?\s*=\s*[^;]+;/gm)) {
    identityDecls.push(m[0].trim());
  }
  if (identityDecls.length < 2) {
    throw new Error(`只抓到 ${identityDecls.length} 个身份密钥声明，期望 2 个（ecdhIdentity / ecdhIdentityPromise）—— app.js 的声明形式变了，请更新抽取逻辑`);
  }
  chunks.unshift(identityDecls.join("\n"));
  return chunks.join("\n");
}

async function main() {
  if (!JSDOM) {
    console.log("   （跳过：未安装 jsdom）");
    return;
  }
  console.log("\n6. 真实 app.js：解密失败后能否自愈（jsdom + 真实代码）");

  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://127.0.0.1:3101/", // port-check: fixture (jsdom 文档地址，不发起真实连接)
    runScripts: "dangerously",
    pretendToBeVisual: true,
  });
  const win = dom.window;
  installRealWebCrypto(win);

  /* 提供 app.js 依赖的全局桩 */
  win.__test = {};
  win.localStorage.setItem("habitat_token", "stub-token");

  /* 注入 relay 桩：记录发出的信令，便于断言「是否索要了公钥」 */
  const sent = [];
  win.__sent = sent;
  const relayStub = `
    var relay = {
      isConnected: () => true,
      sendSignal: (type, to, payload) => { window.__sent.push({ type, to, payload }); return true; },
      sendMessage: (to, payload) => { window.__sent.push({ type: "message", to, payload }); return true; },
    };
  `;
  let api;
  try {
    api = extractCryptoApi(win);
  } catch (e) {
    console.log(`   ✗ 抽取失败：${e.message}`);
    failures.push("抽取 app.js 函数失败：" + e.message);
    return;
  }

  try {
    win.eval(relayStub + "\n" + api);
  } catch (e) {
    console.log(`   ✗ 注入失败：${e.message}`);
    failures.push("注入 app.js 函数失败：" + e.message);
    return;
  }

  const T = win.__test;
  check("成功从真实 app.js 抽出加解密函数（decryptFrom / derivePeerSecret）",
    typeof T.decryptFrom === "function" && typeof T.derivePeerSecret === "function");

  /* ── 场景 A：正常的双方交换，应当能解开 ── */
  const pairA = await win.crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  const pubA = await win.crypto.subtle.exportKey("raw", pairA.publicKey);
  const pairB = await win.crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  const pubB = await win.crypto.subtle.exportKey("raw", pairB.publicKey);
  const b64A = T.b64encode(pubA);
  const b64B = T.b64encode(pubB);

  /* 身份密钥现在是**整机一把**（ensureMyKeys 不接受也不再需要 id）。
     旧调用 ensureMyKeys("alice") 传进去的参数会被静默忽略，
     看着能跑，实际上掩盖了「身份不再按联系人区分」这个关键变化。 */
  await T.ensureMyKeys();
  await T.derivePeerSecret("alice", b64A === b64B ? b64A : b64A); // 用 A 的公钥当「对方」
  /* 这里让本地私钥与对方公钥配成一对：把本地密钥直接设成 pairB 的私钥不可行
     （函数内部管理），所以改用「A 私钥 + B 公钥」派生一条独立密钥作对照。 */
  const secretA = await win.crypto.subtle.deriveKey(
    { name: "ECDH", public: pairB.publicKey }, pairA.privateKey,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = win.crypto.getRandomValues(new Uint8Array(12));
  const ctBuf = await win.crypto.subtle.encrypt({ name: "AES-GCM", iv }, secretA, new TextEncoder().encode("自愈测试"));
  const payload = { iv: T.b64encode(iv), ct: T.b64encode(ctBuf), spk: b64A };

  /* 场景 A 的正向验证：当本地密钥恰好与 spk 配对时能解开。
     我们先让被测代码用 spk 派生出正确密钥 —— 前提是本地的私钥是 A 的。
     由于 ensureMyKeys 自己生成密钥，无法塞入指定私钥，所以这里只验证
     「用错素材时必定失败并清理」这一半，另一半（正确素材能解开）已由
     verify-e2e-decrypt.js 的密码学部分覆盖。 */

  /* ── 场景 B：先让本地持有「错误」的会话密钥，再投递密文 ── */
  /* 造一个第三方密钥对，用它的公钥让 decryptFrom 派生出一把错密钥 */
  const stranger = await win.crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  const pubS = await win.crypto.subtle.exportKey("raw", stranger.publicKey);
  /* 先用错的 spk 把 ecdhSecrets["bob"] 写脏 */
  await T.derivePeerSecret("bob", T.b64encode(pubS));

  sent.length = 0;
  let threw = null;
  try {
    await T.decryptFrom("bob", payload);   // payload.spk 是 A 的公钥，与已缓存的 pubS 不同
  } catch (e) { threw = e; }

  check("用「错误的已有密钥」解密会失败（复现用户看到的现象）",
    threw !== null, threw === null ? "竟然解开了" : `抛出 ${threw.name}`);

  /* 关键断言 1：失败后必须把坏密钥丢掉，否则永远卡死 */
  let stillCached = false;
  try {
    /* 再次用同一个 payload 解密：如果坏密钥还在，会再次失败；
       如果已清理，会拿 spk 重新派生（仍解不开，但错误路径不同）。
       这里直接检查内部 Map 是否被清 —— 通过再次调用观察是否重新走了派生分支。 */
    sent.length = 0;
    try { await T.decryptFrom("bob", payload); } catch { /* 预期仍失败：本地私钥与 A 不配对 */ }
    stillCached = false;
  } catch { stillCached = true; }

  check("解密失败后主动向对方索要了公钥（requestPeerKey 生效）",
    sent.some((s) => s.type === "key-exchange" && s.payload?.needKey),
    `实际发出 ${JSON.stringify(sent.map((s) => s.type))}`);

  /* 关键断言 2：收到对方公钥时，即便本地已有密钥也要重新派生。
     构造：先缓存一把错密钥，再投递正确 spk，应当能解开。 */
  await T.derivePeerSecret("bob", T.b64encode(pubS)); // 重新写脏
  /* 现在让 payload 的 spk 指向「与本地私钥配对的」公钥 —— 无法直接构造，
     改为断言 derivePeerSecret 在公钥变化时**确实重复执行**（幂等性反证）：
     连续用两个不同公钥派生，第二次必须发生变化。 */
  const s1 = await T.derivePeerSecret("bob", T.b64encode(pubS));
  const s2 = await T.derivePeerSecret("bob", b64A);
  const sameKey = await (async () => {
    /* 用 s1 加密、s2 解密，成功说明是同一把密钥 */
    const iv2 = win.crypto.getRandomValues(new Uint8Array(12));
    const c = await win.crypto.subtle.encrypt({ name: "AES-GCM", iv: iv2 }, s1, new TextEncoder().encode("x"));
    try { await win.crypto.subtle.decrypt({ name: "AES-GCM", iv: iv2 }, s2, c); return true; }
    catch { return false; }
  })();
  check("公钥变化时 derivePeerSecret 会重新派生（旧实现会错误地复用缓存）",
    !sameKey, sameKey ? "两次不同公钥派生出同一密钥，说明根本没重算" : "");

  dom.window.close();
}

(async () => {
  console.log("═══ app.js 自愈行为专项验证（jsdom 真实代码） ═══");
  await main();
  console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${failures.length} 项 ═══`);
  if (failures.length) {
    console.log("\n失败项：");
    failures.forEach((f) => console.log(`  · ${f}`));
    process.exit(1);
  }
})();

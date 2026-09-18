/**
 * 「到底是不是真加密」的实证
 *
 * 光在界面上印一句「已加密」没有任何说服力 —— 所以那些字样已经全部摘掉了。
 * 这套断言不看文案，只验证**密码学事实**：
 *   1. 线路上（服务端能看到的部分）根本不存在明文
 *   2. 只有握有对端私钥的一方能解开，第三方（包括服务端）解不开
 *   3. 密文不是明文的简单编码（base64 ≠ 加密）
 *   4. 附件与文本走同一套保护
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
const relaySrc = read("src/relay.js");

const b64 = (buf) => Buffer.from(buf).toString("base64");
const unb64 = (s) => new Uint8Array(Buffer.from(s, "base64"));

(async () => {
  console.log("\n═══ 端到端加密实证 ═══\n");

  /* ══ 一、线路上不存在明文 ══ */
  console.log("1. 线路上看不到明文（Node WebCrypto 实测）");

  const MARKER = "TOPSECRET-PLAINTEXT-MARKER-42";

  const alice = await nodeCrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  const bob = await nodeCrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  const mallory = await nodeCrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);

  const importPub = (raw) => nodeCrypto.subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const pubOf = async (pair) => nodeCrypto.subtle.exportKey("raw", pair.publicKey);
  const derive = (priv, pub) =>
    nodeCrypto.subtle.deriveKey({ name: "ECDH", public: pub }, priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

  const secretAlice = await derive(alice.privateKey, await importPub(await pubOf(bob)));
  const secretBob = await derive(bob.privateKey, await importPub(await pubOf(alice)));
  /* 第三方：拿得到双方公钥（公钥本来就在信令里明文传递），拿不到任一私钥 */
  const secretMallory = await derive(mallory.privateKey, await importPub(await pubOf(alice)));

  const iv = nodeCrypto.getRandomValues(new Uint8Array(12));
  const cipher = await nodeCrypto.subtle.encrypt({ name: "AES-GCM", iv }, secretAlice, new TextEncoder().encode(MARKER));

  /* 这就是服务端实际能看到的全部内容：iv / ct / spk */
  const wire = { iv: b64(iv), ct: b64(cipher), spk: b64(await pubOf(alice)) };
  const wireJson = JSON.stringify(wire);

  check("密文中不含明文字样", !wire.ct.includes(MARKER) && !Buffer.from(unb64(wire.ct)).includes(MARKER), "");
  check("整条线路信封（iv+ct+spk）中不含明文", !wireJson.includes(MARKER), "");
  /* base64 不是加密：如果实现里漏了 encrypt，明文会以 base64 形式「藏」在 ct 里，
     上面那条断言照样通过，所以必须再验一次「ct 不是明文的编码」。 */
  check("密文不是明文的简单编码（base64 ≠ 加密）",
    b64(new TextEncoder().encode(MARKER)) !== wire.ct, "");
  check("密文长度包含 GCM 认证标签（比明文长 16 字节）",
    unb64(wire.ct).length === new TextEncoder().encode(MARKER).length + 16, "");

  /* ══ 二、只有对端能解开 ══ */
  console.log("\n2. 只有握有私钥的一方能解开");

  const byBob = await nodeCrypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(wire.iv) }, secretBob, unb64(wire.ct));
  check("对端（持有自己的私钥 + 对方公钥）可正常解密",
    new TextDecoder().decode(byBob) === MARKER, "");

  let thirdPartyFailed = false;
  try {
    await nodeCrypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(wire.iv) }, secretMallory, unb64(wire.ct));
  } catch { thirdPartyFailed = true; }
  /* 这一条是「端到端」的核心：服务端就算存下全部密文，
     只要没有双方私钥就永远解不开。 */
  check("第三方（仅有双方公钥）无法解密", thirdPartyFailed, "");

  /* 篡改检测：GCM 是认证加密，改一个字节就解不开 */
  const tampered = unb64(wire.ct).slice();
  tampered[0] ^= 0xff;
  let tamperDetected = false;
  try {
    await nodeCrypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(wire.iv) }, secretBob, tampered);
  } catch { tamperDetected = true; }
  check("密文被篡改会被发现（AES-GCM 认证加密）", tamperDetected, "");

  /* ══ 三、附件同样受保护 ══ */
  console.log("\n3. 附件走同一套保护");

  {
    const payload = new Uint8Array(200 * 1024);
    payload.set(new TextEncoder().encode(MARKER), 0); // 明文标记放在文件开头
    payload.set(randomBytes(200 * 1024 - MARKER.length), MARKER.length);

    const fileIv = nodeCrypto.getRandomValues(new Uint8Array(12));
    const fileCipher = await nodeCrypto.subtle.encrypt({ name: "AES-GCM", iv: fileIv }, secretAlice, payload);

    const CHUNK = 128 * 1024;
    const chunks = [];
    for (let i = 0; i < Math.ceil(fileCipher.byteLength / CHUNK); i += 1) {
      chunks.push(b64(fileCipher.slice(i * CHUNK, (i + 1) * CHUNK)));
    }
    check("任一分片都不含文件明文", chunks.every((c) => !c.includes(MARKER) && !Buffer.from(unb64(c)).includes(MARKER)), "");
    check("分片拼接后仍不含明文（整体是密文）",
      !Buffer.concat(chunks.map((c) => Buffer.from(unb64(c)))).includes(MARKER), "");

    const joined = Buffer.concat(chunks.map((c) => Buffer.from(unb64(c))));
    const restored = await nodeCrypto.subtle.decrypt({ name: "AES-GCM", iv: fileIv }, secretBob, joined);
    check("对端可还原出原始字节", Buffer.from(restored).equals(Buffer.from(payload)), "");
  }

  /* ══ 四、实现层面：服务端碰不到明文 ══ */
  console.log("\n4. 服务端只搬运密文");

  check("发送前确实调用了 AES-GCM 加密（不是明文直发）",
    /function encryptFor[\s\S]{0,500}crypto\.subtle\.encrypt/.test(appSrc), "");
  check("线路载荷只含 iv / ct / spk 三个字段",
    /return \{ iv: b64encode\(iv\), ct: b64encode\(cipher\), spk: my\.pubRaw \}/.test(appSrc), "");
  check("附件用与消息同一把会话密钥加密",
    /function encryptBytesFor[\s\S]{0,500}ecdhSecrets\.get/.test(appSrc), "");
  /* 上一条只证明「读到了会话密钥」，不证明真的拿它加密了 ——
     光是「取了钥匙」然后原样转发明文，这条照样通过。必须再断言加密调用本身。 */
  check("附件发送前确实调用 AES-GCM 加密（不是取了密钥却明文直发）",
    /function encryptBytesFor[\s\S]{0,500}crypto\.subtle\.encrypt/.test(appSrc), "");
  /* 服务端一旦具备解密能力，「端到端」就名不副实了 */
  check("服务端代码中不存在任何解密调用", !/subtle\.decrypt|createDecipheriv/.test(relaySrc), "");
  check("服务端不打印消息内容", !/console\.log\([^)]*(payload|envelope)/.test(relaySrc), "");
  check("私钥不可导出（只生成一次设备身份）",
    /generateKey\(\{ name: "ECDH", namedCurve: "P-256" \}, false/.test(appSrc), "");

  console.log(`\n═══ 加密实证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
  process.exit(fail ? 1 : 0);
})();

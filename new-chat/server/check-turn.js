#!/usr/bin/env node
/**
 * TURN 体检工具
 *
 *   npm run check:turn
 *
 * 回答三个问题，按顺序：
 *   ① 地址通不通？          —— 发 STUN Binding，能收到响应说明端口是开的
 *   ② 是不是真的 TURN？      —— 发 Allocate，回 401 说明是真 TURN（需要认证）
 *   ③ **凭据对不对？**       —— 带认证再发一次 Allocate，拿到中继地址才算通过
 *
 * 为什么值得单独做这么一个工具：
 *   TURN 配错的三种情况（端口没开 / 地址写错 / 凭据不对）在浏览器里
 *   **表现完全一样** —— 都是「静默回退到直连」，界面上一点提示都没有。
 *   等到用户报「通话连不上」时，已经分不清是配置还是网络的问题了。
 *   这个脚本把三种情况区分开，直接给出结论。
 *
 * 只依赖 Node 内置模块，不需要装任何东西。
 */

const dgram = require("dgram");
const crypto = require("crypto");
const path = require("path");

/* ---------- 读 .env（不引入 dotenv，逻辑与 src/config.js 保持一致） ---------- */
function loadEnv() {
  const fs = require("fs");
  const file = path.join(__dirname, ".env");
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 0) continue;
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

/* ---------- STUN/TURN 报文 ---------- */
const MAGIC = 0x2112a442;
const TYPE = {
  BINDING_REQUEST: 0x0001,
  BINDING_RESPONSE: 0x0101,
  ALLOCATE_REQUEST: 0x0003,
  ALLOCATE_SUCCESS: 0x0103,
  ALLOCATE_ERROR: 0x0113,
};
const ATTR = {
  /* ⚠️ USERNAME 必须在这里。漏掉的话 attr(undefined, ...) 会把属性类型
     写成 0，coturn 直接回 400 Bad Request —— 而响应里只有 ERROR-CODE
     和 FINGERPRINT，不带 UNKNOWN-ATTRIBUTES，看不出是哪个属性出的问题。
     这个坑真踩过：现象是「无论填什么凭据都是 400」，很容易误判成密码错。 */
  USERNAME: 0x0006,
  MESSAGE_INTEGRITY: 0x0008,
  ERROR_CODE: 0x0009,
  UNKNOWN_ATTRIBUTES: 0x000a,
  REALM: 0x0014,
  NONCE: 0x0015,
  XOR_RELAYED_ADDRESS: 0x0016,
  REQUESTED_TRANSPORT: 0x0019,
  SOFTWARE: 0x8022,
  FINGERPRINT: 0x8028,
};

function pad4(n) { return (4 - (n % 4)) % 4; }

function attr(type, value) {
  const head = Buffer.alloc(4);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(value.length, 2);
  const padding = Buffer.alloc(pad4(value.length));
  return Buffer.concat([head, value, padding]);
}

/** 组装一个 STUN 消息（length 字段由调用方决定是否包含 MESSAGE-INTEGRITY） */
function message(type, txId, attrs, lengthOverride) {
  const body = Buffer.concat(attrs);
  const head = Buffer.alloc(20);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(lengthOverride != null ? lengthOverride : body.length, 2);
  head.writeUInt32BE(MAGIC, 4);
  txId.copy(head, 8);
  return Buffer.concat([head, body]);
}

function parseAttrs(msg) {
  const out = [];
  let off = 20;
  while (off + 4 <= msg.length) {
    const type = msg.readUInt16BE(off);
    const len = msg.readUInt16BE(off + 2);
    const value = msg.slice(off + 4, off + 4 + len);
    out.push({ type, value });
    off += 4 + len + pad4(len);
  }
  return out;
}

/**
 * 一次 TURN 会话 —— **整个对话复用同一个 UDP socket**。
 *
 * ⚠️ 这一点是必须的：coturn 把 nonce 绑定在客户端的**源地址（IP + 端口）**上。
 * 每个请求都新建 socket 的话，源端口每次都变，服务端就会认为 nonce
 * 全部「已过期」，一律回 438 Stale Nonce —— 无论凭据对不对都这样。
 * 实测踩过：表现是「连续 438，无法完成认证」，看起来像 coturn 配置有问题，
 * 其实是自己每次换了源端口。
 */
function createSession(host, port) {
  const sock = dgram.createSocket("udp4");
  const pending = [];
  sock.on("message", (msg) => {
    const p = pending.shift();
    if (!p) return;
    clearTimeout(p.timer);
    p.resolve(msg);
  });
  sock.on("error", () => {
    const p = pending.shift();
    if (p) { clearTimeout(p.timer); p.resolve(null); }
  });
  return {
    send(payload, timeoutMs = 5000) {
      return new Promise((resolve) => {
        const entry = { resolve, timer: null };
        entry.timer = setTimeout(() => {
          const i = pending.indexOf(entry);
          if (i >= 0) pending.splice(i, 1);
          resolve(null);
        }, timeoutMs);
        pending.push(entry);
        sock.send(payload, port, host, (err) => {
          if (!err) return;
          const i = pending.indexOf(entry);
          if (i >= 0) pending.splice(i, 1);
          clearTimeout(entry.timer);
          resolve(null);
        });
      });
    },
    close() { try { sock.close(); } catch {} },
  };
}

/** 长凭据的 key = MD5(username ":" realm ":" password) */
function longTermKey(username, realm, password) {
  return crypto.createHash("md5").update(`${username}:${realm}:${password}`, "utf8").digest();
}

/**
 * 带 MESSAGE-INTEGRITY 的 Allocate 请求。
 *
 * 计算顺序有个容易写错的地方：HMAC 要覆盖到 MESSAGE-INTEGRITY **之前**，
 * 但头部 length 字段必须**已经包含** MESSAGE-INTEGRITY 那 24 字节。
 * 少了这一步，服务端会算出不同的摘要，一律回 401 —— 看起来就像密码错了。
 */
function allocateWithAuth(txId, { username, realm, password, nonce }) {
  const before = [
    attr(ATTR.REQUESTED_TRANSPORT, Buffer.from([17, 0, 0, 0])),      // 17 = UDP
    attr(ATTR.USERNAME, Buffer.from(username, "utf8")),
    attr(ATTR.REALM, Buffer.from(realm, "utf8")),
    attr(ATTR.NONCE, Buffer.from(nonce, "utf8")),
  ];
  const integrityLen = 4 + 20;                                        // 属性头 + 20 字节摘要
  const head = Buffer.alloc(20);
  head.writeUInt16BE(TYPE.ALLOCATE_REQUEST, 0);
  head.writeUInt16BE(Buffer.concat(before).length + integrityLen, 2);
  head.writeUInt32BE(MAGIC, 4);
  txId.copy(head, 8);

  const partial = Buffer.concat([head, ...before]);
  const hmac = crypto.createHmac("sha1", longTermKey(username, realm, password)).update(partial).digest();
  return Buffer.concat([partial, attr(ATTR.MESSAGE_INTEGRITY, hmac)]);
}

/* ---------- 主流程 ---------- */
function parseTarget(url) {
  const m = /^(turns?):([^:?]+):(\d+)/i.exec(String(url).trim());
  return m ? { scheme: m[1].toLowerCase(), host: m[2], port: Number.parseInt(m[3], 10) } : null;
}

async function checkOne(url, creds) {
  console.log(`\n──── ${url} ────`);
  const target = parseTarget(url);
  if (!target) { console.log("  ✗ 地址格式无法解析"); return false; }

  const session = createSession(target.host, target.port);
  try {
    /* ① 通不通 */
    const tx1 = crypto.randomBytes(12);
    const bindRes = await session.send(message(TYPE.BINDING_REQUEST, tx1, []), 4000);
    if (!bindRes) {
      console.log("  ✗ 无响应 —— 端口未开放 / 被防火墙挡住 / 地址写错");
      console.log("     （这一步失败的话，浏览器也会静默回退到直连，界面看不出异常）");
      return false;
    }
    console.log("  ✓ 地址可达");

    /* ② 是不是真 TURN */
    const tx2 = crypto.randomBytes(12);
    const allocReq = message(TYPE.ALLOCATE_REQUEST, tx2, [attr(ATTR.REQUESTED_TRANSPORT, Buffer.from([17, 0, 0, 0]))]);
    const allocRes = await session.send(allocReq, 4000);
    if (!allocRes) { console.log("  ✗ Allocate 无响应"); return false; }

    const type2 = allocRes.readUInt16BE(0);
    const attrs2 = parseAttrs(allocRes);
    const realmAttr = attrs2.find((a) => a.type === ATTR.REALM);
    const nonceAttr = attrs2.find((a) => a.type === ATTR.NONCE);
    const realm = realmAttr ? realmAttr.value.toString("utf8") : "";

    if (type2 === TYPE.ALLOCATE_SUCCESS) {
      console.log("  ✓ 是 TURN，而且**允许匿名中继**（不需要凭据）");
      return true;
    }
    if (type2 !== TYPE.ALLOCATE_ERROR) { console.log("  ✗ 未知响应类型 0x" + type2.toString(16)); return false; }

    const errAttr = attrs2.find((a) => a.type === ATTR.ERROR_CODE);
    const code0 = errAttr && errAttr.value.length >= 4 ? errAttr.value.readUInt8(2) * 100 + errAttr.value.readUInt8(3) : 0;
    console.log(`  ✓ 是 TURN（Allocate 返回 ${code0}${code0 === 401 ? " 需要认证" : ""}），realm = "${realm}"`);

    /* ③ 凭据对不对 */
    if (!creds.username || !creds.password) {
      console.log("  ⚠ 未配置 TURN_USERNAME / TURN_CREDENTIAL —— 无法验证凭据");
      console.log("    这台 TURN 需要认证，缺凭据时浏览器会「连接 → 认证失败 → 静默回退」，");
      console.log("    症状和「压根没配 TURN」一模一样，界面上完全看不出来。");
      return false;
    }
    if (!nonceAttr) { console.log("  ✗ 401 响应里没有 NONCE，无法继续"); return false; }

    /* 438 (Stale Nonce) 是 coturn 的正常行为，不是错误：第一次带认证请求时
       它往往要求换一个更新的 nonce 再试一次。不重试的话，438 会被误读成
       「凭据不对」。最多重试 3 轮，每轮用响应里新给的 nonce。 */
    let nonce = nonceAttr.value.toString("utf8");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const tx = crypto.randomBytes(12);
      const authed = allocateWithAuth(tx, { username: creds.username, realm, password: creds.password, nonce });
      const res = await session.send(authed, 4000);
      if (!res) { console.log("  ✗ 认证请求无响应"); return false; }

      const type = res.readUInt16BE(0);
      const attrs = parseAttrs(res);

      if (type === TYPE.ALLOCATE_SUCCESS) {
        const relay = attrs.find((a) => a.type === ATTR.XOR_RELAYED_ADDRESS);
        let addr = "";
        if (relay && relay.value.length >= 8) {
          const port = relay.value.readUInt16BE(2) ^ (MAGIC >> 16);
          const ip = [relay.value[4] ^ 0x21, relay.value[5] ^ 0x12, relay.value[6] ^ 0xa4, relay.value[7] ^ 0x42].join(".");
          addr = `  中继地址 ${ip}:${port}`;
        }
        console.log(`  ★ 凭据正确 —— 成功分配中继地址 ✓${addr}`);
        return true;
      }

      const errAttr2 = attrs.find((a) => a.type === ATTR.ERROR_CODE);
      const code = errAttr2 && errAttr2.value.length >= 4
        ? errAttr2.value.readUInt8(2) * 100 + errAttr2.value.readUInt8(3) : 0;

      if (code === 438) {
        const fresh = attrs.find((a) => a.type === ATTR.NONCE);
        if (fresh) {
          nonce = fresh.value.toString("utf8");
          console.log(`  · 438 Stale Nonce —— 换用新 nonce 重试（第 ${attempt + 1} 次）`);
          continue;
        }
      }

      /* 非预期错误码：把响应属性全打出来。
         coturn 会用 UNKNOWN-ATTRIBUTES 指出它不认哪个属性，
         比对着一个光秃秃的 400 猜要快得多。 */
      if (code !== 401 && code !== 403) {
        console.log("  · 响应属性转储（排查用）：");
        for (const a of attrs) {
          let extra = "";
          if (a.type === ATTR.ERROR_CODE && a.value.length >= 4) extra = ` code=${a.value.readUInt8(2) * 100 + a.value.readUInt8(3)}`;
          if (a.type === ATTR.UNKNOWN_ATTRIBUTES) extra = " [" + [...a.value].map((b) => "0x" + b.toString(16)).join(",") + "]";
          if (a.type === ATTR.REALM || a.type === ATTR.SOFTWARE) extra = ` "${a.value.toString("utf8")}"`;
          const name = Object.keys(ATTR).find((k) => ATTR[k] === a.type);
          console.log(`      ${name || "0x" + a.type.toString(16)}${extra}`);
        }
      }

      console.log(`  ✗ 凭据被拒绝（${code}）`);
      console.log(code === 401
        ? "     用户名或密码不对。注意 realm 必须与上面显示的一致。"
        : code === 403 ? "     账号存在但被禁止使用（检查 coturn 的 user 配额 / 白名单配置）"
          : "     请核对 coturn 的 user= 配置行");
      return false;
    }
    console.log("  ✗ 连续 438，未能完成认证（coturn 的 nonce 策略异常）");
    return false;
  } finally {
    session.close();
  }
}

(async () => {
  const env = { ...loadEnv(), ...process.env };
  const urls = String(env.TURN_URLS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const creds = { username: env.TURN_USERNAME || "", password: env.TURN_CREDENTIAL || "" };

  console.log("═══════ TURN 体检 ═══════");
  if (!urls.length) {
    console.log("  .env 里没有 TURN_URLS。");
    console.log("  只有 STUN 时，两端都在对称型 NAT 后面（常见于 4G / 企业网）通话连不上。");
    process.exit(1);
  }
  console.log(`  用户名: ${creds.username ? creds.username : "（未配置）"}`);
  console.log(`  密码  : ${creds.password ? "已配置（" + creds.password.length + " 字符）" : "（未配置）"}`);

  let allOk = true;
  for (const url of urls) {
    const ok = await checkOne(url, creds);
    if (!ok) allOk = false;
  }

  console.log("\n═════════════════════════");
  if (allOk) {
    console.log("  ✓ 全部通过。把这份配置原样抄到服务器的 .env 里即可。");
    /* ⚠️ 这一段很重要，别删。
       上面的检查只覆盖**控制面**（Allocate，走 3478），
       而通话的音频/视频走的是 TURN 分配的**中继端口**（默认 49152-65535/UDP）。
       云安全组只开 3478 的话，会出现最难查的一种情况：
         check:turn 全绿、但跨网络通话一直连不上 ——
       因为「能分配地址」和「媒体能通过」是两件事。 */
    console.log("");
    /* ★ 这里说的「中继端口范围」是本项目踩过的最大一个坑，务必读完。
       中继端口是**随机分配**的。如果安全组只放行了一小段（实测遇到过
       只开 49160-49200 的），那么绝大多数通话的中继端口都会被拦 ——
       而**这次检查恰好分到放行范围内的端口时，它会全绿**，极具误导性。
       正确做法：让安全组放行的范围与 coturn 的 min-port/max-port **完全一致**。
       先确认 coturn 的实际范围：
         grep -E "min-port|max-port|external-ip|listening-port" /etc/turnserver.conf
       没配就是默认 49152-65535，建议整段放行 UDP。 */
    console.log("  ⚠️ 这份检查只证明**控制面**通（Allocate 走 3478）。");
    console.log("     通话的音视频走 TURN 分配的**中继端口**，而它是**随机**的 ——");
    console.log("     安全组只放行一小段时，绝大多数通话会被拦，");
    console.log("     而这次检查恰好分到放行内的端口就会全绿（极具误导性）。");
    console.log("     请让安全组放行范围与 coturn 的 min-port/max-port 完全一致：");
    console.log("       grep -E \"min-port|max-port|external-ip\" /etc/turnserver.conf");
    console.log("     没配即默认 49152-65535，建议整段放行 UDP。");
    process.exit(0);
  }
  console.log("  ✗ 有未通过项，见上面逐条说明。");
  process.exit(1);
})();

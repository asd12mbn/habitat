#!/usr/bin/env node
/**
 * TURN 服务器外部验证 · 栖息地
 *
 * 为什么需要它：
 *   「跨运营商通话连不上」的排查极其痛苦 —— TURN 没配、密码不一致、
 *   external-ip 写错、安全组漏放 UDP，**这四种原因的最终症状完全一样**
 *   （接通了没声音没画面，或者干脆连不上）。
 *   在浏览器里打电话试是唯一真实的判据，但一轮试下来要好几分钟，
 *   而且分不清到底卡在哪一层。
 *
 *   这个脚本从**外网视角**分层探测，一层层排除：
 *     ① 网络层 —— UDP/TCP 3478 通不通（安全组、防火墙）
 *     ② STUN 层 —— 服务是否真的在应答（而不是被别的进程占用端口）
 *     ③ TURN 层 —— realm 与 lt-cred-mech 是否生效（不带凭据的 Allocate）
 *     ④ 凭据层 —— 账号密码对不对（带 MESSAGE-INTEGRITY 的 Allocate）
 *     ⑤ 中继层 —— external-ip 对不对（读 XOR-RELAYED-ADDRESS）
 *
 *   第 ⑤ 层是关键：云服务器是「私网 IP + 公网 EIP」的 1:1 NAT，
 *   如果 turnserver.conf 里没写 external-ip，relay 候选里通告的会是
 *   172.x 私网地址 —— 对端永远连不上，而服务端日志一切正常。
 *
 * 用法：
 *   node probe-turn.js                                  # 从 .env 读配置
 *   node probe-turn.js <host> <port> <username> <password>
 *
 * 示例：
 *   node probe-turn.js dkj0314.online 3478 habitat 76e0xxxxxxxxxxxxxxxxxxxxxxxxxxxx
 *
 * 退出码：0 = TURN 完全可用；1 = 某一层失败（输出会指出是哪层）
 */

const crypto = require("crypto");
const dgram = require("dgram");
const net = require("net");
const fs = require("fs");
const path = require("path");

/* ---------- 参数：命令行优先，否则读 .env ---------- */

function readEnv(key) {
  try {
    const text = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m && m[1] === key) {
        return m[2].trim().replace(/^["']|["']$/g, "");
      }
    }
  } catch { /* 没有 .env 就靠命令行参数 */ }
  return "";
}

function resolveTarget() {
  const [aHost, aPort, aUser, aPass] = process.argv.slice(2);
  if (aHost) {
    return { host: aHost, port: Number(aPort) || 3478, user: aUser || "", pass: aPass || "" };
  }
  const url = readEnv("TURN_URLS").split(",")[0].trim();
  /* turn:host:port?transport=udp  →  host / port */
  const m = url.match(/^turns?:(?:\[([^\]]+)\]|([^:?]+))(?::(\d+))?/);
  return {
    host: m ? (m[1] || m[2]) : "",
    port: m && m[3] ? Number(m[3]) : 3478,
    user: readEnv("TURN_USERNAME"),
    pass: readEnv("TURN_CREDENTIAL"),
  };
}

/* ---------- STUN/TURN 报文构造与解析 ---------- */

const COOKIE = 0x2112a442;
const ATTR = {
  USERNAME: 0x0006,
  MESSAGE_INTEGRITY: 0x0008,
  ERROR_CODE: 0x0009,
  REALM: 0x0014,
  NONCE: 0x0015,
  XOR_RELAYED: 0x0016,
  REQUESTED_TRANSPORT: 0x0019,
  XOR_MAPPED: 0x0020,
  SOFTWARE: 0x8022,
};

const newTxId = () => crypto.randomBytes(12);

function build(type, attrs, txId) {
  let len = 0;
  for (const a of attrs) len += 4 + Math.ceil(a.value.length / 4) * 4;
  const buf = Buffer.alloc(20 + len);
  buf.writeUInt16BE(type, 0);
  buf.writeUInt16BE(len, 2);
  buf.writeUInt32BE(COOKIE, 4);
  txId.copy(buf, 8);
  let off = 20;
  for (const a of attrs) {
    buf.writeUInt16BE(a.type, off);
    buf.writeUInt16BE(a.value.length, off + 2);
    a.value.copy(buf, off + 4);
    off += 4 + Math.ceil(a.value.length / 4) * 4;
  }
  return buf;
}

/**
 * 追加 MESSAGE-INTEGRITY（RFC 8489 §14.5）。
 *
 * 两个必须做对的地方：
 *   1. HMAC 的输入是「消息开头到 MESSAGE-INTEGRITY 属性**之前**」，
 *      但长度字段要**按包含该属性之后**的值来写；
 *   2. key 不是密码本身，而是 MD5(username ":" realm ":" password) 的**原始 16 字节**。
 *
 * 写错任何一处，服务端都只会回一个 401 —— 和「密码错」完全无法区分。
 * 这是这个协议最难查的地方。
 */
function appendMessageIntegrity(msg, key) {
  const miOffset = msg.length;
  const out = Buffer.alloc(miOffset + 24);
  msg.copy(out, 0);
  out.writeUInt16BE(miOffset - 20 + 24, 2); // 长度字段指向 MI 属性末尾
  out.writeUInt16BE(ATTR.MESSAGE_INTEGRITY, miOffset);
  out.writeUInt16BE(20, miOffset + 2);
  crypto.createHmac("sha1", key).update(out.slice(0, miOffset)).digest().copy(out, miOffset + 4);
  return out;
}

function parseAttrs(buf) {
  const list = [];
  let off = 20;
  const end = 20 + buf.readUInt16BE(2);
  while (off + 4 <= end) {
    const type = buf.readUInt16BE(off);
    const len = buf.readUInt16BE(off + 2);
    list.push({ type, value: buf.slice(off + 4, off + 4 + len) });
    off += 4 + Math.ceil(len / 4) * 4;
  }
  return list;
}

function decodeXorAddress(v) {
  const family = v[1];
  const port = v.readUInt16BE(2) ^ 0x2112;
  if (family !== 1) return "(IPv6，未解析)";
  const raw = Buffer.from(v.slice(4, 8));
  const ip = [raw[0] ^ 0x21, raw[1] ^ 0x12, raw[2] ^ 0xa4, raw[3] ^ 0x42].join(".");
  return `${ip}:${port}`;
}

const getAttr = (attrs, type) => (attrs.find((a) => a.type === type) || {}).value;
const typeName = (t) => "0x" + t.toString(16).padStart(4, "0");

/* ---------- 主流程 ---------- */

const ok = (s) => `  \x1b[32m✓\x1b[0m ${s}`;
const bad = (s) => `  \x1b[31m✗\x1b[0m ${s}`;
const dim = (s) => `  \x1b[2m${s}\x1b[0m`;

async function main() {
  const { host, port, user, pass } = resolveTarget();

  console.log("\n════════════════════════════════════════");
  console.log("  TURN 外部验证");
  console.log(`  目标 : ${host || "(未指定)"}:${port}`);
  console.log(`  账号 : ${user || "(未配置)"}${pass ? `  密码长度 ${pass.length}` : "  (无密码)"}`);
  console.log("════════════════════════════════════════\n");

  if (!host) {
    console.error(bad("没有目标地址。在命令行传 host，或在 .env 里配 TURN_URLS"));
    process.exit(1);
  }

  /* ---- ① 传输层 ---- */
  console.log("① 传输层");
  const tcpOpen = await new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 5000 });
    s.on("connect", () => { s.destroy(); resolve(true); });
    s.on("error", () => resolve(false));
    s.on("timeout", () => { s.destroy(); resolve(false); });
  });
  console.log(tcpOpen ? ok(`TCP ${port} 可达`) : bad(`TCP ${port} 不可达（安全组/防火墙？）`));

  const sock = dgram.createSocket("udp4");
  const rpc = (msg, timeoutMs = 6000) =>
    new Promise((resolve, reject) => {
      const onMsg = (m) => { sock.off("message", onMsg); resolve(m); };
      sock.on("message", onMsg);
      sock.send(msg, port, host);
      setTimeout(() => { sock.off("message", onMsg); reject(new Error("超时无响应")); }, timeoutMs);
    });

  /* ---- ② STUN 层 ---- */
  console.log("\n② STUN 层（确认应答的是 STUN/TURN 服务，不是随便什么进程）");
  const tx = newTxId();
  let binding;
  try {
    binding = await rpc(build(0x0001, [], tx));
  } catch (err) {
    console.log(bad(`UDP ${port} ${err.message}`));
    console.log(dim("→ 服务没起来，或安全组没放行 UDP。先看 systemctl status coturn 和 ss -lunp | grep " + port));
    process.exit(1);
  }
  const isBinding = binding.readUInt16BE(0) === 0x0101;
  const txMatches = binding.slice(8, 20).equals(tx);
  console.log(isBinding ? ok("Binding Success (0x0101)") : bad(`非预期响应 ${typeName(binding.readUInt16BE(0))}`));
  /* 事务 ID 回显是必须校验的 —— 否则任何 UDP 应答都可能被误判成成功 */
  console.log(txMatches ? ok("事务 ID 回显匹配") : bad("事务 ID 不匹配，应答来源可疑"));
  const mapped = getAttr(parseAttrs(binding), ATTR.XOR_MAPPED);
  if (mapped) console.log(dim(`本机出口地址：${decodeXorAddress(mapped)}`));

  /* ---- ③ TURN 层（不带凭据） ---- */
  console.log("\n③ TURN 层（realm 与认证机制）");
  /* REQUESTED-TRANSPORT 是 4 字节：**首字节是协议号**（UDP=17），后三字节保留为 0。
     写成 writeUInt32BE(17) 会把协议号放到末尾 → 服务端读到协议 0 → 400 Bad Request。
     这个坑花了一整轮排查，别再踩。 */
  const rt = Buffer.alloc(4);
  rt.writeUInt8(17, 0);

  let challenge;
  try {
    challenge = await rpc(build(0x0003, [{ type: ATTR.REQUESTED_TRANSPORT, value: rt }], newTxId()));
  } catch (err) {
    console.log(bad(`Allocate 无响应：${err.message}`));
    process.exit(1);
  }
  const chType = challenge.readUInt16BE(0);
  const chAttrs = parseAttrs(challenge);
  const realm = getAttr(chAttrs, ATTR.REALM);
  const nonce = getAttr(chAttrs, ATTR.NONCE);

  if (chType === 0x0113 && realm && nonce) {
    console.log(ok(`401 挑战正常，REALM = "${realm.toString()}"`));
    console.log(dim("→ lt-cred-mech 已启用（否则不会要求认证）"));
  } else {
    console.log(bad(`期望 401 挑战，实际 ${typeName(chType)}`));
    if (chType === 0x0113) console.log(dim("→ 服务端要求认证但没给 realm/nonce，检查 realm= 是否配置"));
    process.exit(1);
  }

  if (!user || !pass) {
    console.log("\n④⑤ 凭据层 / 中继层：跳过（没提供账号密码）");
    console.log(dim("补上参数再跑：node probe-turn.js " + host + " " + port + " <user> <pass>\n"));
    sock.close();
    process.exit(0);
  }

  /* ---- ④ 凭据层 ---- */
  console.log("\n④ 凭据层（账号密码是否与服务器一致）");
  const key = crypto.createHash("md5").update(`${user}:${realm.toString()}:${pass}`).digest();
  const authed = appendMessageIntegrity(
    build(0x0003, [
      { type: ATTR.REQUESTED_TRANSPORT, value: rt },
      { type: ATTR.USERNAME, value: Buffer.from(user) },
      { type: ATTR.REALM, value: realm },
      { type: ATTR.NONCE, value: nonce },
    ], newTxId()),
    key
  );

  let result;
  try {
    result = await rpc(authed);
  } catch (err) {
    console.log(bad(`Allocate 无响应：${err.message}`));
    process.exit(1);
  }
  const resType = result.readUInt16BE(0);
  const resAttrs = parseAttrs(result);

  if (resType !== 0x0103) {
    const ec = getAttr(resAttrs, ATTR.ERROR_CODE);
    const code = ec ? ec[2] * 100 + ec[3] : "?";
    console.log(bad(`Allocate 被拒，ERROR-CODE = ${code}`));
    if (code === 401) {
      console.log(dim("→ 密码不一致。注意 .env 若是 CRLF 换行，"));
      console.log(dim("  取值时要 tr -d '\\r'，否则密码末尾会多一个回车："));
      console.log(dim("  PASS=$(sed -n 's/^TURN_CREDENTIAL=//p' .env | tr -d '\\r\\n')"));
    } else if (code === 400) {
      console.log(dim("→ 报文被判定为非法。若你改过本脚本，先检查 REQUESTED-TRANSPORT 的字节序"));
    }
    process.exit(1);
  }
  console.log(ok("Allocate 成功 (0x0103) —— 账号密码正确"));

  /* ---- ⑤ 中继层 ---- */
  console.log("\n⑤ 中继层（external-ip 是否正确）");
  const relayed = getAttr(resAttrs, ATTR.XOR_RELAYED);
  if (!relayed) {
    console.log(bad("响应里没有 XOR-RELAYED-ADDRESS"));
    process.exit(1);
  }
  const relayAddr = decodeXorAddress(relayed);
  console.log(`  中继地址 = ${relayAddr}`);

  const isPrivate = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(relayAddr);
  if (isPrivate) {
    console.log(bad("通告的是私网地址！对端永远连不上"));
    console.log(dim("→ turnserver.conf 里补上 external-ip=<公网IP>，然后重启 coturn"));
    process.exit(1);
  }
  console.log(ok("通告的是公网地址，external-ip 正确"));

  console.log("\n════════════════════════════════════════");
  console.log("  \x1b[32mTURN 完全可用\x1b[0m");
  console.log("  下一步：手机开 4G（关 WiFi）↔ 电脑，实打一通电话");
  console.log("════════════════════════════════════════\n");
  sock.close();
}

main().catch((err) => {
  console.error("探测失败：" + err.message);
  process.exit(1);
});

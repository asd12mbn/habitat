/**
 * 生成局域网自签证书（含 SAN），供 HTTPS / WSS 使用。
 *
 * 为什么需要：crypto.subtle 只在**安全上下文**下可用 ——
 * https:// 或 localhost。用 http://<局域网IP> 访问时它是 undefined，
 * 端到端加密直接失效（界面无异常，但消息永远发不出去）。
 *
 * 用法：
 *   node gen-cert.js                 # 自动探测本机局域网 IP 并写入 SAN
 *   node gen-cert.js 10.0.0.5 192.168.1.7   # 手动指定额外 IP
 *
 * 产物（写入 certs/）：
 *   cert.pem  证书
 *   key.pem   私钥
 *
 * 自签证书的代价：手机首次访问会弹「连接不安全」，
 * 点「继续访问 / 高级 → 继续前往」即可。
 * 浏览器仍会把它视为安全上下文，crypto.subtle 可正常使用。
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const OUT_DIR = path.join(__dirname, "certs");
const CERT_PATH = path.join(OUT_DIR, "cert.pem");
const KEY_PATH = path.join(OUT_DIR, "key.pem");

/** 收集本机所有非回环 IPv4 地址 —— 手机要通过这些地址访问，必须进 SAN */
function localIPv4List() {
  const out = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos || []) {
      if (info.family === "IPv4" && !info.internal) out.push(info.address);
    }
  }
  return out;
}

function main() {
  const extraIPs = process.argv.slice(2).filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
  const ips = [...new Set(["127.0.0.1", ...localIPv4List(), ...extraIPs])];

  /* SAN 必须同时包含 IP 和 localhost。
     只写 CN 是不够的 —— 现代浏览器（Chrome/Edge/Safari）完全不看 CN，
     只看 subjectAltName，漏了就会报 NET::ERR_CERT_COMMON_NAME_INVALID。 */
  const sanParts = [
    ...ips.map((ip) => `IP:${ip}`),
    "DNS:localhost",
  ];

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const args = [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", KEY_PATH,
    "-out", CERT_PATH,
    "-days", "825",                       // 825 天是浏览器认可的证书上限，超过会被拒
    "-subj", "/C=CN/O=Habitat Dev/CN=habitat.local",
    "-addext", `subjectAltName=${sanParts.join(",")}`,
    /* 允许作为服务器证书（部分 OpenSSL 3.x 默认不带这个用途，会导致握手失败） */
    "-addext", "extendedKeyUsage=serverAuth",
    /* 自签根，需带 CA:TRUE 才能被当作签发者链的起点 */
    "-addext", "basicConstraints=critical,CA:TRUE",
  ];

  console.log("\n正在生成自签证书…");
  console.log(`  包含地址：${sanParts.join(", ")}\n`);

  try {
    execFileSync("openssl", args, { stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    const msg = err.stderr ? String(err.stderr) : err.message;
    if (/ENOENT/.test(err.code || "") || /not found/i.test(msg)) {
      console.error(
        "[gen-cert] 找不到 openssl。\n" +
        "  · Windows：装 Git for Windows 后它自带 openssl（Git Bash 里可直接用）\n" +
        "  · 或改用 mkcert / 手动生成\n"
      );
    } else {
      console.error("[gen-cert] openssl 执行失败：\n" + msg);
    }
    process.exit(1);
  }

  console.log("✓ 证书已生成：");
  console.log(`    ${CERT_PATH}`);
  console.log(`    ${KEY_PATH}`);
  console.log("\n把下面两行写进 .env（相对路径以 server/ 为基准）：");
  console.log("    TLS_CERT=certs/cert.pem");
  console.log("    TLS_KEY=certs/key.pem");
  console.log("\n然后重启服务：npm start");
  console.log("手机访问 https://<上面列出的局域网IP>:3101"); // port-check: fixture (提示文案)
  console.log("首次会提示证书不受信任 —— 选择「继续访问」即可。\n");
}

main();

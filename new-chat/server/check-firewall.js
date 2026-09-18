/**
 * 防火墙 / 局域网可达性自检
 *
 * 做两件事：
 *   1. 读防火墙规则，确认 Node 是否被放行、覆盖哪些网络配置文件
 *   2. 尝试通过局域网 IP 建立真实连接（HTTP + WebSocket）
 *
 * 注意：本机访问自己的局域网 IP **不会经过防火墙的入站链**
 *      （流量走的是本地回环路径），所以这一步通过不代表另一台设备能通。
 *      它的作用是排除「服务端没绑对网卡 / 端口没监听」这类问题。
 *      真正的跨设备验证必须由另一台机器发起。
 *
 * 用法：node check-firewall.js [端口]
 */
const os = require("os");
const { execSync } = require("child_process");
const WebSocket = require("ws");

const PORT = Number(process.argv[2]) || 3101;

let pass = 0, fail = 0;
const check = (n, ok, d) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${n}${d ? "  " + d : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${n}${d ? "  " + d : ""}`); fail++; }
};

const sh = (cmd) => {
  try { return execSync(cmd, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }); }
  catch { return ""; }
};

/* 找出非虚拟网卡的局域网 IPv4 */
const lanIPs = [];
for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
  for (const a of addrs || []) {
    if (a.family !== "IPv4" || a.internal) continue;
    if (/VMware|VirtualBox|Hyper-V|Loopback/i.test(name)) continue;
    lanIPs.push({ name, ip: a.address });
  }
}

console.log("\n═══ 防火墙 / 局域网可达性自检 ═══\n");

/* ---------- 1. 网络配置文件 ---------- */
console.log("1. 当前网络配置文件");
const profileOut = sh('netsh advfirewall monitor show currentprofile');
const activeProfile = /公用/.test(profileOut) ? "公用 (Public)"
  : /专用/.test(profileOut) ? "专用 (Private)"
  : /域/.test(profileOut) ? "域 (Domain)" : "未知";
console.log(`   当前生效：${activeProfile}`);
console.log(`   局域网地址：${lanIPs.length ? lanIPs.map((l) => `${l.ip} (${l.name})`).join(", ") : "未检测到"}`);

/* ---------- 2. Node 放行规则 ---------- */
console.log("\n2. Node.js 放行规则");
const rulesOut = sh('netsh advfirewall firewall show rule name=all dir=in verbose');

/* netsh 输出是按块排列的，按「规则名称」切分后逐块判断 */
const blocks = rulesOut.split(/规则名称:\s*/).slice(1).map((b) => b.split(/\r?\n\s*\r?\n/)[0]);
const nodeBlocks = blocks.filter((b) => /node\.exe|Node\.js|Habitat/i.test(b));

if (!nodeBlocks.length) {
  check("存在 Node 的入站放行规则", false, "未找到任何 Node 规则");
} else {
  console.log(`   找到 ${nodeBlocks.length} 条 Node 相关入站规则：`);
  const coveredProfiles = new Set();
  let allowCount = 0;
  for (const b of nodeBlocks) {
    const name = b.split("\n")[0].trim();
    const prog = (/程序:\s*(.+)/.exec(b) || [])[1]?.trim() || "(未指定)";
    const prof = (/配置文件:\s*(.+)/.exec(b) || [])[1]?.trim() || "?";
    const action = (/操作:\s*(.+)/.exec(b) || [])[1]?.trim() || "?";
    const proto = (/协议:\s*(.+)/.exec(b) || [])[1]?.trim() || "?";
    if (action === "允许") allowCount++;
    prof.split(",").forEach((p) => coveredProfiles.add(p.trim()));
    console.log(`     · ${name}  [${proto}/${prof}/${action}]`);
    console.log(`       ${prog}`);
  }

  check("存在「允许」类型的 Node 入站规则", allowCount > 0, `${allowCount} 条允许`);
  /* 关键：规则要覆盖当前生效的配置文件，否则等于没放行 */
  const needProfile = /公用/.test(activeProfile) ? "公用" : /专用/.test(activeProfile) ? "专用" : "域";
  check(`放行规则覆盖当前配置文件「${needProfile}」`,
    coveredProfiles.has(needProfile) || coveredProfiles.has("任何") || coveredProfiles.has("域,专用,公用"),
    `已覆盖：${[...coveredProfiles].join(", ")}`);
}

/* ---------- 3. 端口监听 ---------- */
console.log("\n3. 服务端监听状态");
const netstat = sh("netstat -ano");
const listening = new RegExp(`TCP\\s+0\\.0\\.0\\.0:${PORT}\\s`, "m").test(netstat)
  || new RegExp(`TCP\\s+\\[::\\]:${PORT}\\s`, "m").test(netstat);
check(`端口 ${PORT} 绑定在 0.0.0.0（所有网卡）`, listening,
  listening ? "局域网内其他设备可访问此端口" : `只绑了 127.0.0.1 的话局域网访问不到，请用 HOST=0.0.0.0 启动`);

/* ---------- 4. 通过局域网 IP 真实连接 ---------- */
async function probeLan() {
console.log("\n4. 经局域网 IP 的真实连接（本机自测）");
if (!lanIPs.length) {
  check("检测到局域网 IP", false, "没有可用地址");
} else {
  const ip = lanIPs[0].ip;
  const base = `http://${ip}:${PORT}`;
  try {
    const res = await fetch(`${base}/healthz`);
    check(`HTTP ${base}/healthz 可达`, res.status === 200, `HTTP ${res.status}`);
  } catch (e) {
    check(`HTTP ${base}/healthz 可达`, false, e.message);
  }

  /* WebSocket 握手：确认 /relay 路径也通 */
  await new Promise((resolve) => {
    const ws = new WebSocket(`ws://${ip}:${PORT}/relay`);
    const t = setTimeout(() => { try { ws.terminate(); } catch {} resolve(); }, 4000);
    ws.on("open", () => { clearTimeout(t); check(`WebSocket ws://${ip}:${PORT}/relay 可握手`, true, ""); ws.close(); resolve(); });
    /* 无 token 会被服务端以 4001 关闭，能走到 close 说明 TCP/HTTP 升级链路是通的 */
    ws.on("close", (code) => {
      clearTimeout(t);
      check(`WebSocket ws://${ip}:${PORT}/relay 可握手`, code === 4001,
        code === 4001 ? "（被 4001 拒绝属正常：未带令牌）" : `关闭码 ${code}`);
      resolve();
    });
    ws.on("error", (err) => { clearTimeout(t); check(`WebSocket ws://${ip}:${PORT}/relay 可握手`, false, err.message); resolve(); });
  });
}
}

probeLan().then(() => {
console.log(`\n═══ 自检完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
if (fail === 0) {
  console.log("  本机侧一切正常。若另一台设备仍连不上，问题在对方或网络层：");
  console.log("    · 对方能否 ping 通本机 IP");
  console.log("    · 校园网 / 公司网常开「客户端隔离」，同网段设备互相不可见");
  console.log("    · 试试用手机热点把两台设备连到同一个网，排除网络隔离");
  console.log("    · 路由器若有「AP 隔离」「访客网络」需关闭\n");
} else {
  console.log("  按上面 ✗ 的提示逐项修复。\n");
}
process.exit(fail === 0 ? 0 : 1);
});

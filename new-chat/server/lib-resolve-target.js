/**
 * 统一的「被测服务地址」解析。
 *
 * 为什么需要这个模块：
 *   项目历史上多个测试脚本各自写死了端口（3090 / 3000 / 3010），
 *   服务端启动端口一变，脚本就连到别的服务上去了。
 *   更糟的是 3000 端口上通常跑着无关的 Web 服务，于是脚本会
 *   对着一个返回 HTML 的网站做 JSON 断言，报出一堆「失败」——
 *   把「脚本配置过期」伪装成「功能坏了」。
 *
 * 解析顺序（越靠前越权威）：
 *   1. 调用方显式传入的 BASE / HOST（环境变量）
 *   2. 本机 netstat 里正在 LISTENING 的 3xxx 端口（本项目惯例段）
 *   3. .env 里的 PORT
 *   4. 兜底 3101（server.js 的实际默认值）
 *
 * 关键设计：只认「本项目正在跑的服务」，所以要求该端口能通过
 * /healthz 探针，避免误中 3000 上的无关站点。
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execSync } = require("child_process");

const HEALTH_PATH = "/healthz";

/**
 * 允许连接自签证书。
 *
 * 本项目默认用 `npm run gen:cert` 生成的自签证书提供 HTTPS，
 * 而 Node 的 fetch 默认会因证书不受信任而直接失败 ——
 * 那样所有测试都会连不上服务，报出一片「假失败」，
 * 把「证书自签」这个正常状态伪装成「服务坏了」。
 *
 * 只在**测试进程**内放宽（这里是被测试脚本 require 的模块），
 * 生产服务端不受影响。这也解释了为什么必须在模块加载时就设置：
 * undici 在首次建连时读取该变量。
 */
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

/* 上面这行会触发 Node 打印告警，容易让人误以为出了问题，这里主动说明一句 */
process.on("warning", (w) => {
  if (w.name === "Warning" && /NODE_TLS_REJECT_UNAUTHORIZED/.test(w.message)) return;
  console.warn(`[warn] ${w.message}`);
});

/** 取本机非回环的 IPv4 地址（局域网 IP），跳过 VMware/Hyper-V 的虚拟网段 */
function lanIPv4() {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== "IPv4" || a.internal) continue;
      // 192.168.21.x / 192.168.222.x 是本机虚拟网卡，其他设备访问不到
      if (/^192\.168\.(21|222)\./.test(a.address)) continue;
      return a.address;
    }
  }
  return "127.0.0.1";
}

/** 列出本机所有处于 LISTENING 的端口号 */
function listeningPorts() {
  try {
    const out = execSync("netstat -ano", {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
    });
    const ports = new Set();
    for (const line of out.split("\n")) {
      const m = line.match(/^\s*TCP\s+\S*?:(\d+)\s+\S+\s+LISTENING/i);
      if (m) ports.add(Number(m[1]));
    }
    return [...ports];
  } catch {
    return [];
  }
}

/**
 * 探测某端口上的服务，返回它实际使用的协议。
 *
 * 必须先 https 再 http：服务端一旦启用 TLS，用 http 去连会直接被拒
 * （连接被重置），此时若只试 http，就会把一个正在正常运行的服务
 * 误判成「没起来」，然后回退到兜底地址 —— 于是所有断言对着一个
 * 不存在的实例跑，报出一片假失败。
 *
 * 自签证书需要 rejectUnauthorized: false 才能连上（本地测试场景可接受）。
 */
async function probeService(port, host = "127.0.0.1") {
  for (const scheme of ["https", "http"]) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch(`${scheme}://${host}:${port}${HEALTH_PATH}`, {
        signal: ctrl.signal,
        ...(scheme === "https" ? { dispatcher: undefined } : {}),
      }).catch(async (e) => {
        /* Node 的 fetch 不认自签证书，需要放宽校验。
           undici 通过 Agent 控制，这里用 NODE_TLS_REJECT_UNAUTHORIZED 兜底。 */
        if (scheme === "https") {
          const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
          process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
          try {
            const r2 = await fetch(`${scheme}://${host}:${port}${HEALTH_PATH}`, { signal: ctrl.signal });
            process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
            return r2;
          } catch {
            process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
            throw e;
          }
        }
        throw e;
      });
      clearTimeout(t);
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      if (text === "ok") return scheme;
    } catch {
      /* 换下一个协议 */
    }
  }
  return null;
}

/** 某个端口上是否就是本项目的服务（用 /healthz 探针识别） */
async function isOurService(port) {
  return (await probeService(port)) !== null;
}

/**
 * 向运行中的服务问它是什么时候启动的。
 *
 * 用途：`server.js` / `src/*.js` 改了却不重启，服务会一直跑旧代码 ——
 * 这个坑本项目踩过两次（最典型的一次是加完 file 分支没重启，两端文件探针
 * 全部超时，排查时被伪装成「网络不通」）。有了启动时刻，就能拿它和源码
 * mtime 比对，把「该不该重启」变成一条机器能回答的问题。
 *
 * 旧版本服务没有 startedAt 字段，返回 null —— 调用方要能容忍，
 * 别把「问不出来」当成「需要重启」。
 */
async function queryStartedAt(base) {
  const prev = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${base.replace(/\/$/, "")}/api/health`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const body = await res.json();
    return body?.startedAt || null;
  } catch {
    return null;
  } finally {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = prev;
  }
}

/**
 * 解析出应该测哪个地址。
 * @returns {Promise<{base:string, host:string, port:string, source:string}>}
 */
async function resolveTarget() {
  // 1) 显式指定优先
  if (process.env.BASE) {
    const base = process.env.BASE.replace(/\/$/, "");
    const u = new URL(base);
    return { base, host: u.hostname, port: u.port || "80", source: "env BASE", scheme: u.protocol.replace(":", "") };
  }

  // 2) 探测正在监听的 3xxx 端口，挑一个确实是本项目服务的
  //    端口大的优先（一般是最新起的实例）
  const candidates = listeningPorts()
    .filter((p) => p >= 3000 && p < 4000)
    .sort((a, b) => b - a);

  for (const port of candidates) {
    const scheme = await probeService(port);
    if (scheme) {
      const useLan = process.env.HOST !== "127.0.0.1" && process.env.HOST !== "localhost";
      const h = useLan ? lanIPv4() : "localhost";
      return {
        base: `${scheme}://${h}:${port}`,
        host: h,
        port: String(port),
        source: `netstat 探测(${scheme})`,
        scheme,
      };
    }
  }

  // 3) .env —— 顺便读它声明的 TLS 配置，判断该用哪个协议
  const h0 = process.env.HOST || lanIPv4();
  const useLan0 = process.env.HOST !== "127.0.0.1" && process.env.HOST !== "localhost";
  const hh = useLan0 ? h0 : "localhost";
  try {
    const envFile = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    const m = envFile.match(/^\s*PORT\s*=\s*(\d+)/m);
    if (m) {
      const tlsOn = /^\s*TLS_CERT\s*=\s*\S/m.test(envFile) && /^\s*TLS_KEY\s*=\s*\S/m.test(envFile);
      const scheme = tlsOn ? "https" : "http";
      return { base: `${scheme}://${hh}:${m[1]}`, host: hh, port: m[1], source: `.env(${scheme})`, scheme };
    }
  } catch {
    /* 没有 .env 就往下走 */
  }

  // 4) 兜底：直接探测 3101 的协议，探测不到按 http 处理
  const scheme = (await probeService(3101, "127.0.0.1")) || "http";
  return { base: `${scheme}://${hh}:3101`, host: hh, port: "3101", source: "默认值", scheme };
}

module.exports = { resolveTarget, lanIPv4, listeningPorts, isOurService, probeService, queryStartedAt };

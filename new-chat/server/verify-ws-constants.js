/**
 * 验证 relay-client 的连接状态判断不依赖全局 WebSocket 常量。
 *
 * 背景（真实故障）：
 *   isConnected() 原本写成 `this.ws?.readyState === WebSocket.OPEN`。
 *   它依赖「全局 WebSocket 构造器上的静态常量」。
 *   一旦该全局被替换、被 polyfill 覆盖，或运行在没提供这些常量的
 *   内嵌 WebView 里，WebSocket.OPEN 就是 undefined，
 *   于是 `1 === undefined` 恒为 false —— isConnected() 永远返回 false。
 *
 *   后果正是用户反馈的「看得到在线却聊不了」：
 *   好友在线状态来自 REST 接口，照常显示；
 *   而发送逻辑走 `if (relay.isConnected())`，
 *   恒 false 就永远走「当前离线，消息仅保存在本机」分支，
 *   一条也发不出去。控制台安静，没有任何报错。
 *
 * 用法：node verify-ws-constants.js
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

let pass = 0, fail = 0;
const check = (n, ok, d) => {
  if (ok) { console.log(`   \x1b[32m✓\x1b[0m ${n}${d ? "  " + d : ""}`); pass++; }
  else { console.log(`   \x1b[31m✗\x1b[0m ${n}${d ? "  " + d : ""}`); fail++; }
};

const src = fs.readFileSync(path.join(__dirname, "public", "relay-client.js"), "utf8");

function makeEnv(withConstants) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { runScripts: "dangerously" });
  const w = dom.window;
  const s = w.document.createElement("script");
  s.textContent = src;
  w.document.head.appendChild(s);

  /* 替身：实例 readyState=1 表示已连接。
     是否提供静态常量由参数决定，用来复现两种环境。 */
  const Fake = class { constructor() { this.readyState = 1; } send() {} close() {} };
  if (withConstants) {
    Fake.CONNECTING = 0; Fake.OPEN = 1; Fake.CLOSING = 2; Fake.CLOSED = 3;
  }
  w.WebSocket = Fake;
  return w;
}

console.log("\n═══ WebSocket 连接状态判断 ═══\n");

console.log("1. 全局常量存在（正常浏览器）");
{
  const w = makeEnv(true);
  const r = w.eval(`(() => {
    const c = new RelayClient("ws://localhost:3101/relay"); // port-check: fixture
    c.ws = new WebSocket("ws://x");
    return { ok: c.isConnected(), rs: c.ws.readyState };
  })()`);
  check("已连接的 ws 判定为 connected", r.ok === true, `readyState=${r.rs}`);
}

console.log("\n2. 全局常量缺失（曾导致「在线但发不出消息」）");
{
  const w = makeEnv(false);
  const hasConst = w.eval("typeof WebSocket.OPEN");
  check("测试前提：WebSocket.OPEN 确实缺失", hasConst === "undefined", `typeof = ${hasConst}`);

  const r = w.eval(`(() => {
    const c = new RelayClient("ws://localhost:3101/relay"); // port-check: fixture
    c.ws = new WebSocket("ws://x");
    return { ok: c.isConnected(), rs: c.ws.readyState };
  })()`);
  check("常量缺失时依然能正确判定已连接", r.ok === true,
    r.ok ? `readyState=${r.rs}` : "仍为 false —— 消息将一条也发不出去");
}

console.log("\n3. 未连接时不能误判为已连接");
{
  const w = makeEnv(false);
  const r = w.eval(`(() => {
    const c = new RelayClient("ws://localhost:3101/relay"); // port-check: fixture
    c.ws = new WebSocket("ws://x");
    c.ws.readyState = 0;            // CONNECTING
    const connecting = c.isConnected();
    c.ws.readyState = 3;            // CLOSED
    const closed = c.isConnected();
    c.ws = null;
    const none = c.isConnected();
    return { connecting, closed, none };
  })()`);
  check("CONNECTING 不算已连接", r.connecting === false, "");
  check("CLOSED 不算已连接", r.closed === false, "");
  check("无 ws 实例不算已连接", r.none === false, "");
}

console.log("\n4. 源码不应再引用全局常量");
{
  const stripped = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const refs = [...stripped.matchAll(/WebSocket\.(OPEN|CLOSED|CONNECTING|CLOSING)/g)].map((m) => m[0]);
  check("实现里不再依赖 WebSocket.* 常量", refs.length === 0,
    refs.length ? `仍有 ${[...new Set(refs)].join(", ")}` : "全部改用字面量 1 / 3");
}

console.log(`\n═══ 验证完成：通过 ${pass} 项，失败 ${fail} 项 ═══\n`);
process.exit(fail === 0 ? 0 : 1);

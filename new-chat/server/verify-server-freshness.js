/**
 * 运行中的服务，跑的是不是当前这份代码？
 *
 * 背景：`server.js` 和 `src/*.js` 是**进程启动时加载**的，改完不重启，
 * 服务会一直跑旧代码，而且不报任何错。本项目踩过两次：
 *
 *   - 加完 relay 的 file 分支没重启 → 两端文件探针全部超时。
 *     现象看起来像「网络不通」，实际是服务端压根没有那条分支。
 *   - presence/status 广播日志加完了，但看日志时一直没动静。
 *
 * 两次靠的都是人记得「哦要重启」，而记忆靠不住。这个脚本把它变成
 * 一条机器能回答的问题：拿服务自报的启动时刻，和源码的 mtime 比。
 *
 * 用法：node verify-server-freshness.js
 *
 * ⚠️ 只管**服务端源码**（server.js / src/ / lib-*.js）。
 *    `public/` 下的静态文件是每次请求读盘的，改了不用重启，
 *    把它们也算进来的话会天天报「过期」，那这个检查就没人看了。
 *
 * ⚠️ 它是「环境状态提醒」，不是「代码回归」。服务过期时**不影响代码本身
 *    的对错**，所以不该把 `test:all` 后面那二十个套件全挡掉。
 *    用 `HABITAT_ALLOW_STALE_SERVER=1` 可以只提示不判失败。
 */
const fs = require("fs");
const path = require("path");
const { resolveTarget, queryStartedAt } = require("./lib-resolve-target");

const ROOT = __dirname;

/* 需要「重启才生效」的文件：进程启动时被 require 或直接执行的那些。
   新增服务端模块时记得加进来 —— 漏了不会报错，但也就失去了意义。 */
const RUNTIME_FILES = (() => {
  const files = ["server.js"];
  const srcDir = path.join(ROOT, "src");
  if (fs.existsSync(srcDir)) {
    for (const f of fs.readdirSync(srcDir)) {
      if (f.endsWith(".js")) files.push(path.join("src", f));
    }
  }
  for (const f of fs.readdirSync(ROOT)) {
    if (/^lib-.*\.js$/.test(f)) files.push(f);
  }
  return files;
})();

let passed = 0;
let failed = 0;
const check = (label, ok, detail = "") => {
  if (ok) { passed += 1; console.log(`   ✓ ${label}${detail ? `  ${detail}` : ""}`); }
  else { failed += 1; console.log(`   ✗ ${label}${detail ? `  ${detail}` : ""}`); }
};

(async () => {
  console.log("\n═══ 服务是否跑着当前代码 ═══\n");

  console.log("1. 源码清单");
  check("扫到了服务端源码", RUNTIME_FILES.length > 0, `${RUNTIME_FILES.length} 个文件`);
  /* 静态文件不该参与比较：算进来的话每次改前端都会误报「过期」 */
  const wronglyIncluded = RUNTIME_FILES.filter((f) => f.startsWith("public"));
  check("不含 public/ 静态文件（它们每次请求读盘，不需要重启）",
    wronglyIncluded.length === 0, wronglyIncluded.join(", "));

  const target = await resolveTarget();
  console.log(`\n2. 目标服务  ${target.base}  （来源：${target.source}）`);

  const startedRaw = await queryStartedAt(target.base);
  if (!startedRaw) {
    /* 问不出来**不等于**过期：可能是旧版服务还没这个字段，
       也可能压根没连上。这两种都该跳过而不是判失败 ——
       否则换一台机器、换一个版本就红一片，检查立刻失去可信度。 */
    check("服务能报告自己的启动时刻", false,
      "连不上，或这是没有 startedAt 字段的旧版服务 —— 无法判断，已跳过");
    console.log(`\n═══ 完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
    process.exit(1);
  }
  const startedAt = new Date(startedRaw);
  check("服务能报告自己的启动时刻", !Number.isNaN(startedAt.getTime()), startedRaw);

  console.log("\n3. 源码 mtime 与服务启动时刻");
  /* 逐文件比，而不是只看最新的那个：比较要能指出**是哪个文件**变新了，
     否则用户拿到一句「代码比服务新」还是不知道该改什么。 */
  const newer = [];
  for (const rel of RUNTIME_FILES) {
    const abs = path.join(ROOT, rel);
    let st;
    try { st = fs.statSync(abs); } catch { continue; }
    if (st.mtime > startedAt) newer.push({ rel, mtime: st.mtime });
  }

  for (const { rel, mtime } of newer.sort((a, b) => b.mtime - a.mtime)) {
    console.log(`     较新：${rel.padEnd(24)} ${mtime.toISOString()}`);
  }

  const fresh = newer.length === 0;
  /* 允许降级为警告：跑全量回归时，服务过期会让**所有**套件都对着旧代码跑，
     但代码本身没写错。用环境变量兜住这一种情况，其余照常判失败。 */
  const soft = process.env.HABITAT_ALLOW_STALE_SERVER === "1";
  check("所有服务端源码都不比服务新（即：跑的就是当前代码）",
    fresh || soft,
    fresh ? "" : `${newer.length} 个文件改于服务启动之后，服务仍在跑旧代码 —— 请重启${soft ? "（已按宽松模式放行）" : ""}`);

  console.log(`\n═══ 完成：通过 ${passed} 项，失败 ${failed} 项 ═══\n`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error("检查异常:", e);
  process.exit(1);
});

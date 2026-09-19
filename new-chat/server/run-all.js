#!/usr/bin/env node
/**
 * 跑完 test:all:chain，顺便核对 README 里写的项数。
 *
 * ── 为什么需要这一层 ──
 *
 * README 顶部写着「N 项 / M 个套件」，下面的表格里每个套件还各有一个项数。
 * 这些数字**已经漂移过三次**（763→765、test:infra 65→66、test:perf 35→36），
 * 每一次都是人工逐行对出来的 —— 因为没人守着它们。
 *
 * 为什么守不了：verify-test-infra 是 test:all 的**第一棒**，
 * 它跑的时候后面的套件还没跑，自然不知道它们各有几项。
 * 所以只能把检查放在**最外层**：先跑完整条链，再从输出里把数字收上来。
 *
 * ── 设计取舍 ──
 *
 * · 输出**实时透传**（pipe 出来立刻写回 stdout），不缓冲到最后 ——
 *   否则跑一分钟什么都看不见，会以为卡死了。
 * · 子进程的退出码原样传出；README 数字对不上时**不**改变退出码，
 *   只打警告 —— 数字过期是文档问题，不该让回归变红而掩盖真正的测试失败。
 * · 链本身放在 test:all:chain 里保持原样，这样这一层出问题也能绕开它跑。
 *
 * 用法：npm run test:all   （或 npm run test:all:chain 只跑链、不核对）
 */
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const chain = pkg.scripts["test:all:chain"];

if (!chain) {
  console.error("✗ package.json 里找不到 test:all:chain —— 这一层就是包着它跑的。");
  process.exit(2);
}

/* 命令 → npm 脚本名，用来把链里的每一项对应回 README 表格里那一行 */
const nameByCmd = {};
for (const [name, cmd] of Object.entries(pkg.scripts)) {
  if (name !== "test:all" && name !== "test:all:chain") nameByCmd[cmd] = name;
}

const child = spawn(chain, { shell: true, cwd: ROOT, stdio: ["inherit", "pipe", "inherit"] });

let buf = "";
child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);          // 实时透传，不缓冲
  buf += chunk.toString();
});

child.on("close", (code) => {
  const problems = checkReadmeCounts(buf);
  if (problems.length) {
    console.log("\n" + "─".repeat(60));
    console.log("\x1b[33m[!]\x1b[0m README 里的项数过期了（不影响本次测试结果）：");
    for (const p of problems) console.log("      " + p);
    console.log("    → 把 README 里对应的数字改成实际值即可。");
    console.log("─".repeat(60) + "\n");
  } else {
    console.log("\n\x1b[32m[✓]\x1b[0m README 里的项数与实际一致\n");
  }
  process.exit(code === null ? 1 : code);
});

/**
 * 把输出里每个套件的「通过 N 项，失败 0 项」收集起来，和 README 对。
 * @returns {string[]} 不一致的描述；空数组表示全对
 */
function checkReadmeCounts(output) {
  const problems = [];
  const counts = [...output.matchAll(/通过 (\d+) 项，失败 0 项/g)].map((m) => Number(m[1]));
  const cmds = chain.split("&&").map((s) => s.trim());

  if (counts.length !== cmds.length) {
    problems.push(`跑了 ${cmds.length} 个命令，只收到 ${counts.length} 个结果 —— 可能有套件中途崩了`);
    return problems;
  }

  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

  /* 1. 总数 */
  const headline = readme.match(/一次跑完所有套件[（(]\s*(\d+)\s*项\s*\/\s*(\d+)\s*个套件[）)]/);
  const actualTotal = counts.reduce((a, b) => a + b, 0);
  if (!headline) {
    problems.push("README 里没找到「N 项 / M 个套件」这一行");
  } else {
    if (Number(headline[1]) !== actualTotal) {
      problems.push(`总数：README 写 ${headline[1]}，实际 ${actualTotal}`);
    }
    if (Number(headline[2]) !== cmds.length) {
      problems.push(`套件数：README 写 ${headline[2]}，实际 ${cmds.length}`);
    }
  }

  /* 2. 每个套件各一行 */
  const readmeMap = {};
  for (const m of readme.matchAll(/^\| `npm(?: run)? ([\w:]+)`\s*\|[^|]*\|\s*(\d+)\s*\|/gm)) {
    readmeMap[m[1]] = Number(m[2]);
  }
  cmds.forEach((cmd, i) => {
    const name = nameByCmd[cmd];
    if (!name) return;
    const doc = readmeMap[name];
    if (doc === undefined) {
      problems.push(`${name}：README 表格里没有这一行（实际 ${counts[i]} 项）`);
    } else if (doc !== counts[i]) {
      problems.push(`${name}：README 写 ${doc}，实际 ${counts[i]}`);
    }
  });

  return problems;
}

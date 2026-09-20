const fs=require("fs");
let s=fs.readFileSync("public/app.js","utf8");
let n=0;

const from1="  pc.__diag = { state, types: types || \"无\" };";
const to1="  const turnCount = (currentIceServers() || []).filter((s) =>\n    [].concat(s.urls || []).some((u) => /^turns?:/.test(String(u)))\n  ).length;\n  pc.__diag = { state, types: types || \"无\", turnCount };";
if(!s.includes(from1)){ console.log("  X step1 not found"); process.exit(1); }
s=s.split(from1).join(to1);
n++;
console.log("  V step1: added turnCount field");

// Status line update - escape the dollar signs
const oldLine='  el.textContent = d ? `${text} · ICE:${d.state} 候选:${d.types}${d.pair ? " 通道:" + d.pair : ""}` : text;';
const newLine='  el.textContent = d ? `${text} · ICE:${d.state} 候选:${d.types} TURN:${d.turnCount ?? "?"}${d.pair ? " 通道:" + d.pair : ""}` : text;';
if(!s.includes(oldLine)){ console.log("  X step2 not found"); process.exit(1); }
s=s.split(oldLine).join(newLine);
n++;
console.log("  V step2: status line now shows TURN:N");

fs.writeFileSync("public/app.js",s);
console.log("Total: " + n);
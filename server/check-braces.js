const fs = require('fs');
const c = fs.readFileSync('C:/Users/0717/Documents/Codex/2026-09-16/new-chat/outputs/app.js', 'utf8');
let d = 0;
for (let i = 0; i < c.length; i++) {
  if (c[i] === '{') d++;
  if (c[i] === '}') { d--; if (d < 0) { console.log('Extra } at char ' + i); break; } }
}
console.log('Final depth:', d);

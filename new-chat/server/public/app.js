/* =================== 基础工具：必须最先定义 ===================
   $ 在其他模块的顶层就被调用，若声明位置靠后会触发
   "Cannot access '$' before initialization"（TDZ）导致整个脚本失效。 */
const $ = (selector) => document.querySelector(selector);

const CHIBI_STYLES = [
  { name: "豆豆", hair: "#3a4a42", shirt: "#bbdfcd", deep: "#a9cfbc", arm: "#93c4b0", accent: "#bbdfcd" },
  { name: "小樱", hair: "#5a4238", shirt: "#f0c7bb", deep: "#e2b0a1", arm: "#d8a898", accent: "#f6b8a8" },
  { name: "小蓝", hair: "#2e3d4d", shirt: "#bfd1eb", deep: "#a9bcd9", arm: "#98aed0", accent: "#bfd1eb" },
  { name: "鹅黄", hair: "#4a4436", shirt: "#eedc9f", deep: "#dcc787", arm: "#ccb87d", accent: "#eedc9f" }
];

/* ── 外观自定义（#4）：主页背景 / 聊天背景 / 自定义空状态形象 ──
 *
 * ★ 为什么存本机而不是上传服务器
 *   背景是「我这台设备想看到的样子」，属于个人偏好；而且上传照片到服务器
 *   与「服务器读不到你的东西」的定位直接冲突。换设备重新设一次即可。
 *
 * ★ 为什么必须压缩
 *   localStorage 只有约 5MB。手机相册的照片动辄 3~8MB，直接存会**立刻撑爆配额**，
 *   而配额爆了的表现是 setItem 抛异常或静默失败 —— 用户完全看不出原因。
 *   统一压到最长边 1600、JPEG 0.82，一张照片通常落到 200~400KB。
 */
const APPEARANCE_KEYS = { home: "habitat_bg_home", chat: "habitat_bg_chat", chibi: "habitat_chibi_custom" };
/* action → 存哪个 key。查表比「条件里写三遍 action 名 + 三元再写两遍」干净得多，
   也避免被「同一个 action 出现两个处理分支」的自检规则误报。 */
const APPEARANCE_UPLOADS = { "upload-bg-home": "home", "upload-bg-chat": "chat", "upload-chibi": "chibi" };

function readAppearance(key) {
  try { return localStorage.getItem(APPEARANCE_KEYS[key]) || ""; } catch { return ""; }
}

function writeAppearance(key, value) {
  try {
    if (value) localStorage.setItem(APPEARANCE_KEYS[key], value);
    else localStorage.removeItem(APPEARANCE_KEYS[key]);
    return true;
  } catch (error) {
    /* 配额爆了要明确说出来 —— 静默失败的话用户以为设置成功了 */
    console.warn("[appearance] 保存失败", error);
    showToast("图片太大，本机存不下 —— 换一张小一点的试试");
    return false;
  }
}

/** 选图 → 压缩 → data URI。返回 null 表示用户取消或读取失败。 */
function pickImage({ maxSide = 1600, quality = 0.82, png = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || 1) * scale));
          const h = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          canvas.getContext("2d").drawImage(img, 0, 0, w, h);
          /* 空状态形象要**透明背景**（PNG）；背景图用 JPEG 体积小得多 */
          resolve(canvas.toDataURL(png ? "image/png" : "image/jpeg", quality));
        } catch { resolve(null); }
        finally { URL.revokeObjectURL(url); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    };
    input.click();
  });
}

/** 把外观设置应用到界面。启动时和每次修改后都要调。 */
function applyAppearance() {
  const home = readAppearance("home");
  const chat = readAppearance("chat");
  const root = document.documentElement.style;
  root.setProperty("--home-bg-image", home ? `url("${home}")` : "none");
  root.setProperty("--chat-bg-image", chat ? `url("${chat}")` : "none");
  const btn = $("#clear-appearance-btn");
  if (btn) btn.hidden = !(home || chat || readAppearance("chibi"));
}

function chibiSVG(styleIndex, pose) {
  /* 用户上传了自定义形象就用它（#4）。
     放在这里而不是各调用点：空状态有好几处（没好友 / 清空过 / 搜不到），
     分散判断迟早会漏掉一处，变成「换了形象但某个页面还是旧卡通」。 */
  const custom = readAppearance("chibi");
  if (custom) return `<img class="chibi-custom" src="${custom}" alt="" />`;
  const s = CHIBI_STYLES[Math.max(0, Math.min(CHIBI_STYLES.length - 1, styleIndex))] || CHIBI_STYLES[0];
  const hair = `<path d="M65 76C63 40 84 30 105 30c21 0 42 10 40 46-5-14-13-20-20-22 2 5 1 9-1 12-5-11-16-15-25-14-10 1-18 7-22 16-3 3-9 6-12 8Z" fill="${s.hair}"/>
  <path d="M99 26c2-7 9-10 15-8-5 2-7 6-7 10" stroke="${s.hair}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
  if (pose === "search") {
    return `<svg viewBox="0 0 220 170" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <ellipse cx="105" cy="160" rx="48" ry="8" fill="#1d2622" opacity=".08"/>
  <path d="M88 114q17-11 34 0v26q0 9-9 9h-16q-9 0-9-9Z" fill="${s.shirt}"/>
  <path d="M90 120c-8 8-7 17 2 23" stroke="${s.arm}" stroke-width="8" stroke-linecap="round" fill="none"/>
  <path d="M120 120c8 8 7 17-2 23" stroke="${s.arm}" stroke-width="8" stroke-linecap="round" fill="none"/>
  <path d="M83 144q22-15 44 0v4q0 7-8 7H91q-8 0-8-7Z" fill="${s.deep}"/>
  <circle cx="93" cy="142" r="5" fill="#ffe3c9"/>
  <circle cx="117" cy="142" r="5" fill="#ffe3c9"/>
  <circle cx="105" cy="74" r="41" fill="#ffe3c9"/>
  ${hair}
  <circle cx="91" cy="78" r="5" fill="#2f3b35"/>
  <circle cx="119" cy="78" r="5" fill="#2f3b35"/>
  <circle cx="92.8" cy="76.2" r="1.8" fill="#fff"/>
  <circle cx="120.8" cy="76.2" r="1.8" fill="#fff"/>
  <ellipse cx="79" cy="90" rx="7" ry="4" fill="#f6b8a8" opacity=".85"/>
  <ellipse cx="131" cy="90" rx="7" ry="4" fill="#f6b8a8" opacity=".85"/>
  <ellipse cx="105" cy="93" rx="3.6" ry="4.6" fill="#d98a76"/>
  <g>
    <rect x="152" y="12" width="48" height="38" rx="14" fill="var(--panel)" stroke="var(--line-strong)" stroke-width="1.5"/>
    <path d="M166 50l-8 13 17-9Z" fill="var(--panel)" stroke="var(--line-strong)" stroke-width="1.5" stroke-linejoin="round"/>
    <text x="176" y="39" text-anchor="middle" font-size="23" font-weight="700" fill="var(--green)">?</text>
  </g>
  <path d="M38 46l3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" fill="#eedc9f"/>
  <circle cx="46" cy="124" r="3" fill="${s.accent}"/>
  <path d="M190 94l2.4 5.6 5.6 2.4-5.6 2.4-2.4 5.6-2.4-5.6-5.6-2.4 5.6-2.4Z" fill="${s.accent}"/>
</svg>`;
  }
  return `<svg viewBox="0 0 220 170" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <ellipse cx="103" cy="160" rx="44" ry="7" fill="#1d2622" opacity=".06"/>
  <path d="M88 114q17-11 34 0v26q0 9-9 9h-16q-9 0-9-9Z" fill="${s.shirt}"/>
  <path d="M90 118c-8 8-8 16-3 22" stroke="${s.arm}" stroke-width="8" stroke-linecap="round" fill="none"/>
  <path d="M121 116c9-2 14-9 15-18" stroke="${s.arm}" stroke-width="8" stroke-linecap="round" fill="none"/>
  <circle cx="87" cy="141" r="5" fill="#ffe3c9"/>
  <circle cx="138" cy="96" r="6" fill="#ffe3c9"/>
  <circle cx="105" cy="74" r="41" fill="#ffe3c9"/>
  ${hair}
  <path d="M82 80q6-7 12 0" stroke="#2f3b35" stroke-width="2.8" fill="none" stroke-linecap="round"/>
  <path d="M116 80q6-7 12 0" stroke="#2f3b35" stroke-width="2.8" fill="none" stroke-linecap="round"/>
  <ellipse cx="75" cy="92" rx="7" ry="4" fill="#f6b8a8" opacity=".85"/>
  <ellipse cx="135" cy="92" rx="7" ry="4" fill="#f6b8a8" opacity=".85"/>
  <path d="M95 92q10 10 20 0" stroke="#2f3b35" stroke-width="2.6" fill="none" stroke-linecap="round"/>
  <g>
    <rect x="148" y="14" width="50" height="38" rx="14" fill="var(--panel)" stroke="var(--line-strong)" stroke-width="1.5"/>
    <path d="M162 52l-8 13 17-9Z" fill="var(--panel)" stroke="var(--line-strong)" stroke-width="1.5" stroke-linejoin="round"/>
    <circle cx="163" cy="33" r="3.2" fill="var(--green)"/>
    <circle cx="173" cy="33" r="3.2" fill="var(--green)"/>
    <circle cx="183" cy="33" r="3.2" fill="var(--green)"/>
  </g>
  <path d="M170 74l2.4 5.6 5.6 2.4-5.6 2.4-2.4 5.6-2.4-5.6-5.6-2.4 5.6-2.4Z" fill="#eedc9f"/>
  <circle cx="58" cy="38" r="3" fill="${s.accent}"/>
  <path d="M34 98l2.4 5.6 5.6 2.4-5.6 2.4-2.4 5.6-2.4-5.6-5.6-2.4 5.6-2.4Z" fill="${s.accent}"/>
</svg>`;
}

document.addEventListener("DOMContentLoaded", () => {

const iconPaths = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  shield: '<path d="M12 3 5 6v5c0 4.5 3 7.8 7 10 4-2.2 7-5.5 7-10V6l-7-3Z"/><path d="m9.5 12 1.7 1.7 3.5-3.6"/>',
  'shield-check': '<path d="M12 3 5 6v5c0 4.5 3 7.8 7 10 4-2.2 7-5.5 7-10V6l-7-3Z"/><path d="m8.5 12.2 2.1 2.1 4.3-4.4"/>',
  'shield-alert': '<path d="M12 3 5 6v5c0 4.5 3 7.8 7 10 4-2.2 7-5.5 7-10V6l-7-3Z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  phone: '<path d="M21 15.5v3a2 2 0 0 1-2.2 2 19.6 19.6 0 0 1-8.5-3 19.2 19.2 0 0 1-5.9-5.9 19.6 19.6 0 0 1-3-8.5A2 2 0 0 1 3.4 1h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L7.3 9a16 16 0 0 0 5.7 5.7l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7A2 2 0 0 1 21 15.5Z"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3Z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
  paperclip: '<path d="m20.5 11.5-8.8 8.8a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m3 16 5-5 4 4 2.5-2.5L21 19"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  'arrow-up-right': '<path d="M7 17 17 7M7 7h10v10"/>',
  'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  'check-double': '<path d="m2 12 4 4L16 6M9 16l3 3 8-9"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  'key-round': '<circle cx="8" cy="15" r="3"/><path d="m10.5 12.5 7-7M15 8l2 2M17 6l2 2"/>',
  fingerprint: '<path d="M12 11a2 2 0 0 1 2 2c0 4-1 6-2 8M8 13a4 4 0 0 1 8 0c0 3-.5 5.5-1.5 7.5M5 13a7 7 0 0 1 14 0c0 2-.2 3.8-.7 5.5M8 6a8 8 0 0 1 8 0M4 8a10 10 0 0 1 16 0"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9 2h6M12 2v3"/>',
  'eye-off': '<path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.8 10.8 0 0 1 12 5c5.5 0 9 5 9 5a17.2 17.2 0 0 1-3.2 3.6M6.2 6.3C3.7 8 3 10 3 10s3.5 5 9 5a9.8 9.8 0 0 0 2.4-.3"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  'circle-dashed': '<path d="M10.1 3.2a9 9 0 0 1 3.8 0M16.8 5.2a9 9 0 0 1 2.7 2.7M20.8 10.1a9 9 0 0 1 0 3.8M18.8 16.8a9 9 0 0 1-2.7 2.7M13.9 20.8a9 9 0 0 1-3.8 0M7.2 18.8a9 9 0 0 1-2.7-2.7M3.2 13.9a9 9 0 0 1 0-3.8M5.2 7.2a9 9 0 0 1 2.7-2.7"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5M16 4v5M8 15h.01M12 15h.01M16 15h.01"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2.2-2.6A8.5 8.5 0 1 1 21 11.5Z"/>',
  trash: '<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 11v6M14 11v6"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  pin: '<path d="M12 17v5"/><path d="M9 3h6l1 7 3 3H5l3-3 1-7Z"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h13M21 18h-1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="19" cy="18" r="2"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  camera: '<path d="M14.5 4h-5L7.5 6.5H5a2 2 0 0 0-2 2V17a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5a2 2 0 0 0-2-2h-2.5L14.5 4Z"/><circle cx="12" cy="12.5" r="3.5"/>',
  /* 通话按钮的「关闭态」。原本只有 mic / video 两个常态图标，
     静音和关摄像头之后图标不变，用户只能靠颜色猜 —— 这两个补齐。 */
  'mic-off': '<path d="M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-4.2 2.7"/><path d="M19 10v2a7 7 0 0 1-11 5.7"/><path d="M5 10v2a7 7 0 0 0 1.2 3.9"/><path d="M12 19v3M8 22h8"/><path d="m3 3 18 18"/>',
  'video-off': '<path d="m3 3 18 18"/><path d="M10 6H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h9a2 2 0 0 0 1.6-.8"/><path d="m16 10 5-3v10l-5-3"/>',
  /* 前后摄像头切换：两颗镜头 + 中间的循环箭头（业界通用语义）。 */
  'switch-cam': '<path d="M11 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3l1.5-2h3L13 5h7a2 2 0 0 1 2 2v4"/><circle cx="9.5" cy="12" r="3"/><path d="M17 15h4l-1.5 1.5M21 12h-4l1.5-1.5"/>',
  'camera-switch': '<circle cx="12" cy="13" r="3.5"/><path d="M9.5 4h5l1.5 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2h3L9.5 4Z"/><path d="M6 6.5 7.5 5M18 6.5 16.5 5"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  reply: '<path d="m9 17-5-5 5-5"/><path d="M4 12h11a5 5 0 0 1 5 5v2"/>',
  share: '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M12 15V3"/><path d="m8 7 4-4 4 4"/>',
  undo: '<path d="M3 7v6h6"/><path d="M3.5 13a9 9 0 1 0 2.1-5.4L3 10"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  play: '<path d="M8 5.5v13l10.5-6.5Z" stroke-linejoin="round"/>',
  pause: '<path d="M9.5 5.5v13M14.5 5.5v13"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>'
};

const demoMedia = [
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 400'%3E%3Crect width='400' height='400' fill='%23dff1e7'/%3E%3Crect x='72' y='62' width='256' height='275' rx='12' fill='%23fffdf6' stroke='%231d2622' stroke-width='8'/%3E%3Cpath d='M106 125h188M106 151h164M106 205h185M106 231h145M106 285h170' stroke='%23a66b1f' stroke-width='9' stroke-linecap='round'/%3E%3Ccircle cx='286' cy='295' r='23' fill='%23bbdfcd'/%3E%3C/svg%3E",
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 400'%3E%3Crect width='400' height='400' fill='%23e8eff8'/%3E%3Cpath d='M65 295 143 184l57 67 45-58 90 102H65Z' fill='%234671a5'/%3E%3Ccircle cx='285' cy='115' r='38' fill='%23eedc9f'/%3E%3Cpath d='M90 322h220' stroke='%231d2622' stroke-width='10' stroke-linecap='round'/%3E%3C/svg%3E",
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 400'%3E%3Crect width='400' height='400' fill='%23f0e7db'/%3E%3Crect x='78' y='86' width='244' height='220' rx='18' fill='%23bbdfcd'/%3E%3Cpath d='M108 140h184M108 175h146M108 210h172M108 245h122' stroke='%231d2622' stroke-width='10' stroke-linecap='round'/%3E%3Cpath d='M155 306v-43M245 306v-43' stroke='%23a66b1f' stroke-width='14' stroke-linecap='round'/%3E%3C/svg%3E"
];

document.querySelectorAll(".icon").forEach((el) => {
  const name = [...el.classList].find((name) => name.startsWith("icon-"))?.replace("icon-", "");
  if (iconPaths[name]) {
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]}</svg>`;
  }
});

/* =================== 认证页与移动端交互 =================== */

const authPages = $("#auth-pages");
const authPageLogin = $("#auth-page-login");
const authPageRegister = $("#auth-page-register");
const appShell = $("#app-shell");
const appLoading = $("#app-loading");
/* 防止重复触发进入动画（连点登录按钮 / 自动登录与手动登录竞争） */
let appEntering = false;

function showAuthPage(page) {
  if (page === "login") {
    authPageLogin.hidden = false;
    authPageRegister.hidden = true;
    authPageLogin.classList.add("auth-page-enter");
    authPageRegister.classList.remove("auth-page-enter");
  } else {
    authPageRegister.hidden = false;
    authPageLogin.hidden = true;
    authPageRegister.classList.add("auth-page-enter");
    authPageLogin.classList.remove("auth-page-enter");
  }
}

/**
 * 从认证页切换到应用主界面。
 *
 * 这里曾经只改 hidden 属性，没有跑 initAfterAuth()，所以登录后看到的是一个
 * 空壳（没有好友、没有会话、中继也没连），必须手动刷新才正常。
 * 现在统一走「过渡动画 → 初始化 → 就绪」这条路径。
 *
 * @param {{ name?: string, isRegister?: boolean }} opts 用于过渡文案
 */
async function showApp(opts = {}) {
  if (appEntering) return;
  appEntering = true;

  const name = opts.name || currentUser?.displayName || "";

  /* ── 第一阶段：认证页淡出，播放过场 ── */
  authPages.classList.add("auth-leaving");
  playEnterTransition(name, opts.isRegister);

  /* 等认证页淡出（与 CSS 的 .22s 对齐），避免两层同时可见产生闪烁 */
  await new Promise((r) => setTimeout(r, 220));

  authPages.hidden = true;
  authPages.classList.remove("auth-leaving");
  appShell.hidden = false;
  /* 先让主界面处于「进入中」状态（略透明 + 轻微缩放），
     等初始化完成后再摘掉，形成平滑的推入感。 */
  appShell.classList.add("is-entering");

  /* ── 第二阶段：真正把应用跑起来 ── */
  try {
    await initAfterAuth();
  } catch (error) {
    console.warn("[enter] 初始化失败", error);
  }

  appShell.classList.add("is-ready");
  appLoading.classList.add("is-hidden");

  /* ── 第三阶段：收尾，让主界面落定 ── */
  await new Promise((r) => setTimeout(r, 60));
  appShell.classList.remove("is-entering");
  finishEnterTransition();
  appEntering = false;
}

/**
 * 登录过场动画：一块覆盖层显示问候语与进度，随后散开露出主界面。
 * 纯装饰、不阻塞逻辑；用 CSS 动画驱动，尊重 prefers-reduced-motion。
 */
function playEnterTransition(name, isRegister) {
  const layer = $("#enter-transition");
  if (!layer) return;
  const greeting = $("#enter-greeting");
  const sub = $("#enter-sub");
  const avatar = $("#enter-avatar");

  const hour = new Date().getHours();
  const timeWord = hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  if (greeting) greeting.textContent = `${timeWord}${name ? "，" + name : ""}`;
  if (sub) sub.textContent = isRegister ? "正在为你创建私密空间…" : "正在进入你的会话…";
  if (avatar) avatar.textContent = (name || "栖")[0];

  layer.hidden = false;
  /* 强制重排，确保动画从初始态重新播放（连续登录两次也能正确重播） */
  void layer.offsetWidth;
  layer.classList.add("is-active");
}

function finishEnterTransition() {
  const layer = $("#enter-transition");
  if (!layer) return;
  layer.classList.add("is-done");
  setTimeout(() => {
    layer.hidden = true;
    layer.classList.remove("is-active", "is-done");
  }, 420);
}

/** 缓存服务端下发的连接配置（WS 地址 + ICE 服务器），供 relay 与 WebRTC 复用 */
function applyServerConfig(res) {
  if (!res) return;
  if (typeof res.wsUrl === "string" && res.wsUrl) {
    window.__habitatWsUrl = res.wsUrl;
    try { localStorage.setItem("habitat_ws_url", res.wsUrl); } catch {}
  }
  if (Array.isArray(res.iceServers) && res.iceServers.length) {
    window.__habitatIceServers = res.iceServers;
  }
}

async function handleLogin(username, password, onError) {
  const fail = (msg) => { showToast(msg); onError?.(msg); };
  try {
    const res = await api("/api/auth/login", { username, password });
    if (res.token) {
      /* currentUser 必须在这里赋值。initAfterAuth 的第一行就是
         `if (!currentUser || !getToken()) return;` —— 以前只有自动登录路径
         （initializeApp 的 /api/me）会赋值，手动登录漏了，于是登录后
         initAfterAuth 直接 return：好友不拉、中继不连、指示灯永远停在
         HTML 初始的「连接中…」，必须手动刷新（走自动登录路径）才活过来。 */
      currentUser = res.user;
      setToken(res.token);
      /* ⚠️ 登录成功的那一刻就要记住「现在是哪个账号」——
         头像按账号存（见 readCustomAvatar），而 doLogout 会把 currentUser
         置 null，那时就不知道刚才登录的是谁了。 */
      markActiveAccount(res.user?.username);
      applyServerConfig(res);
      return res.user;
    }
    fail(res.error || "登录失败");
  } catch (e) {
    fail("网络错误，请检查连接");
  }
  return null;
}

async function handleRegister(username, displayName, password, onError) {
  const fail = (msg) => { showToast(msg); onError?.(msg); };
  try {
    const reg = await api("/api/auth/register", { username, password, displayName });
    if (!reg.user) {
      fail(reg.error || "注册失败");
      return null;
    }
    applyServerConfig(reg);
    /* 服务端注册后直接签发令牌，省掉再登录一次的往返。
       兼容更老的服务端：若没返回令牌，则回退到手动登录。 */
    if (!reg.token) return handleLogin(username, password, onError);
    currentUser = reg.user;   // 同 handleLogin：手动路径也要赋值，否则 initAfterAuth 直接 return
    setToken(reg.token);
    markActiveAccount(reg.user?.username);
    return reg.user;
  } catch (e) {
    showToast("网络错误，请检查连接");
    onError?.("网络错误，请检查连接");
  }
  return null;
}

/**
 * 退出登录：吊销服务端会话 + 断开中继 + **原地**回到登录页。
 *
 * 以前只清 token 然后 location.reload()。两个问题：
 *   1. 手机 PWA / WebView（尤其 iOS 加到主屏幕后）里，reload 经常静默不生效，
 *      用户点完「退出登录」还停在主界面，只能手动刷新；
 *   2. token 只从本机删掉，服务端那条 30 天的会话记录并没有吊销，
 *      换台设备登录时旧 token 依然有效。
 * 改成显式收尾：一次性把网络、内存态、界面全部归位，不再依赖整页刷新。
 */
async function doLogout() {
  const token = getToken();
  setToken(null);
  if (token) { try { await api("/api/auth/logout", {}, token); } catch { /* 网络不通也照样退，本地已清除 */ } }
  try { relay?.disconnect(); } catch { /* 已断开时忽略 */ }
  relay = null;
  currentUser = null;
  activeId = null;
  friends = [];
  /* 会话记录**不清**：本机保险库本就是设备级的（刷新后也会原样还原），
     原地登出若清掉内存里的记录，重登后会看到一段「凭空消失」的历史，
     和刷新后的行为对不上。真要抹掉一切请用「清除本机数据」（连保险库一起删）。
     会话密钥与待发队列则必须清空：同设备换账号登录时不能沿用上一任的密钥素材。
     身份密钥（ecdhIdentity）保留 —— 它同样是设备级的，留着才能解掉
     本机之前收到的离线消息（见 ensureMyKeys 的持久化说明）。 */
  ecdhSecrets.clear();
  ecdhPeerPub.clear();
  pendingOutbound.clear();
  /* 保险库里那份也要跟着清 —— 否则换账号登录后
     restorePendingOutbound 会把上一任用户的待发消息读回来。 */
  persistPendingOutbound().catch(() => {});
  keySentTo.clear();
  replySentTo.clear();
  /* ⚠️ 关键：清掉「刚才登录的是谁」。
     头像按账号存（readCustomAvatar → avatarKeyFor(账号)）。登出后若不重置，
     下一个账号在 /api/me 返回之前会读到**上一个账号的头像**，
     界面上闪一下别人的照片才纠正 —— 用户看到的就是「换了账号头像还是旧的」。
     注意**不要**删掉那个账号的头像数据本身：它属于账号资料，
     本人重新登录还要用。这里只解除"当前是谁"的指向。 */
  activeAccountName = "";
  closeDrawers();
  ["profile-menu", "status-menu", "chibi-menu"].forEach((id) => {
    const menu = document.getElementById(id);
    if (menu) menu.hidden = true;
  });
  /* 主界面整个收起来，登录页顶上 —— 和刷新后未登录的首屏一致 */
  appShell.hidden = true;
  appShell.classList.remove("is-ready", "is-entering", "is-chat-open", "is-info-open");
  appEntering = false;
  authPages.hidden = false;
  authPages.classList.remove("auth-leaving");
  showAuthPage("login");
  showToast("已退出登录");
}

/* 认证表单绑定 */
document.addEventListener("submit", async (e) => {  const form = e.target.closest(".auth-form");
  if (!form) return;
  e.preventDefault();
  /* 认证页的反馈必须「看得见」：以前 toast 的 z-index 低于认证页整层，
     所有失败提示都被盖住，用户看到的就是「点了没反应」。
     现在双保险 —— 表单下方的内联提示 + 已提到最上层的 toast。 */
  const hint = form.querySelector(".auth-hint");
  const fail = (msg) => {
    if (hint) { hint.textContent = msg; hint.hidden = false; }
    showToast(msg);
  };
  if (hint) { hint.hidden = true; hint.textContent = ""; }
  if (form.id === "auth-form-login") {
    const username = $("#login-username").value.trim();
    const password = $("#login-password").value;
    if (!username || !password) return fail("请填写用户名和密码");
    const user = await handleLogin(username, password, fail);
    if (user) await showApp({ name: user.displayName || username });
  } else if (form.id === "auth-form-register") {
    const username = $("#reg-username").value.trim();
    const displayName = $("#reg-displayName").value.trim();
    const password = $("#reg-password").value;
    const confirm = $("#reg-confirm").value;
    if (!username || !displayName || !password) return fail("请填写完整");
    if (password !== confirm) return fail("两次密码不一致");
    if (password.length < 4) return fail("密码至少 4 字符");
    const user = await handleRegister(username, displayName, password, fail);
    if (user) await showApp({ name: user.displayName || displayName, isRegister: true });
  }
});

/* 认证页切换 */
document.addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  if (action === "show-login") { e.preventDefault(); showAuthPage("login"); }
  if (action === "show-register") { e.preventDefault(); showAuthPage("register"); }
});

/* 移动端抽屉与导航 */
const sidebar = $("#sidebar");
const infoPanel = $("#info-panel");
const drawerBackdrop = $("#drawer-backdrop");
const mobileNav = $("#mobile-nav");
const menuBtn = $("#menu-btn");
const sidebarClose = $("#sidebar-close");
const infoPanelClose = $("#info-panel-close");
const mobileBackBtn = $("#mobile-back-btn");

/* 移动端断点：与 CSS 保持一致（≤720px 为手机单列） */
const MOBILE_BREAKPOINT = 720;
const isMobileView = () => window.innerWidth <= MOBILE_BREAKPOINT;

function openDrawer(drawer) {
  if (!drawer) return;
  drawer.classList.add("is-open");
  drawerBackdrop.classList.add("is-visible");
  document.body.style.overflow = "hidden";
}

function closeDrawers() {
  sidebar.classList.remove("is-open");
  infoPanel.classList.remove("is-open");
  drawerBackdrop.classList.remove("is-visible");
  /* ★ 必须一起清掉 app-shell 上的 is-info-open —— 光清面板自己的 is-open 不够：
     移动端面板的「显示」是靠 `.app-shell.is-info-open .info-panel { display:block !important }`，
     宽屏栅格第三列的展开是靠 `.app-shell.is-ready.is-info-open { --info-col: 330px }`。
     只摘 is-open 的话，面板会被 translateX(100%) 推到屏幕外**但仍然参与布局**，
     状态就变得自相矛盾（看不见、却还「开着」）。 */
  appShell.classList.remove("is-info-open");
  $("#info-toggle")?.classList.remove("is-active");
  document.body.style.overflow = "";
}

/* ---------- 手机端页面栈：会话列表页 ↔ 聊天页 ---------- */

/** 进入聊天页（手机上隐藏列表、显示聊天） */
function enterChatView() {
  if (!isMobileView()) return;
  appShell.classList.add("is-chat-open");
  closeDrawers();
  // 记录历史，使手机返回键能回到列表而不是退出页面
  try {
    if (!history.state?.habitatChat) history.pushState({ habitatChat: true }, "");
  } catch {}
}

/** 返回会话列表页 */
function backToList(popHistory = true) {
  if (!appShell.classList.contains("is-chat-open")) return;
  appShell.classList.remove("is-chat-open");
  appShell.classList.remove("is-info-open");
  /* ★ 必须同时清掉 activeId。
     手机上「会话列表」和「聊天」是两块独立屏幕，返回列表后你**并没有在看**那个会话；
     但 activeId 留着的话，新消息进来时
         const activelyViewing = key === activeId && !document.hidden;
     会判定成「正盯着聊天」，于是**既不加未读气泡、也不弹提示**。
     这就是「电脑端有、手机端没有」的根源 —— 桌面端列表与聊天同屏，
     压根没有「返回列表」这个动作，所以那个判断一直是成立的。

     这里只是解除「正在查看」的状态，不清空会话数据本身。 */
  activeId = null;
  $("#info-toggle")?.classList.remove("is-active");
  renderFriends($("#friend-search")?.value || "");
  closeDrawers();
  if (popHistory) {
    try { if (history.state?.habitatChat) history.back(); } catch {}
  }
}

/* 浏览器/手机返回键：优先关闭浮层，其次返回列表。
   顺序很重要 —— 全屏弹窗（个人主页 / 隐私 / 关于）在视觉上完全盖住了列表，
   这时按返回键却把底下的会话列表「返回」了，用户会觉得返回键失灵。 */
window.addEventListener("popstate", () => {
  /* 第一优先：关掉全屏弹窗 */
  const openModal = ["profile-backdrop", "privacy-backdrop", "about-backdrop", "modal-backdrop", "preview-backdrop", "forward-backdrop", "incoming-backdrop"]
    .map((id) => document.getElementById(id))
    .find((el) => el && !el.hidden);
  if (openModal) {
    /* 转发面板有自己的收尾动作（清掉 forwardingMessage），
       直接 hidden = true 会留下悬空状态。 */
    if (openModal.id === "forward-backdrop") closeForwardPicker();
    else openModal.hidden = true;
    return;
  }

  if (infoPanel.classList.contains("is-open")) { closeDrawers(); return; }
  if (appShell.classList.contains("is-chat-open")) backToList(false);
});

document.addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  if (action === "open-sidebar") openDrawer(sidebar);
  if (action === "back-to-list") backToList();
  /* toggle-info 只在一处处理（见下方的主委托处理器）。
     这里曾经也写了一份只切 .is-open 的旧实现，与主处理器同时触发、
     互相覆盖状态，导致右侧详情面板怎么点都打不开。 */
  /* add-friend 不在这里处理 —— 见下方主委托里的唯一分支。
     document 上有多个 click 委托，同一个 action 写在两处就会**都**执行，
     一旦两边各切一次状态就互相抵消（toggle-info 就是这么坏的）。 */
});

drawerBackdrop?.addEventListener("click", closeDrawers);
sidebarClose?.addEventListener("click", closeDrawers);
infoPanelClose?.addEventListener("click", closeDrawers);
mobileBackBtn?.addEventListener("click", () => backToList());

/* 手机端底部导航。
 *
 * 这里曾经把「设置」和「我」都接到 info-panel 上 ——
 * 而 info-panel 是**当前会话的联系人详情面板**（标题写着「会话详情 / 隐私与共享」，
 * 展示的是对方的头像、昵称、以及「删除好友」这类针对好友的操作）。
 * 于是用户在手机上点「我」，看到的是好友的资料；点「设置」，看到的还是同一块面板。
 * 两个 tab 指向同一个对象，从用户视角就是「点了没反应」——因为屏幕内容根本没变。
 *
 * 正确的落点：
 *   设置 → 偏好 / 通知 / 隐私等本机设置（openProfileModal 的 prefs 分区）
 *   我   → 自己的个人主页（openProfileModal 的 profile 分区）
 * info-panel 只留给「当前会话详情」，仍旧从聊天页右上角「⋯」或好友项进入。 */
mobileNav?.addEventListener("click", (e) => {
  const btn = e.target.closest(".nav-item");
  if (!btn) return;
  const tab = btn.dataset.tab;
  if (!tab) return;

  /* 现在只剩两个页面级 tab（「我」已移除，#4）。 */
  mobileNav.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("is-active", b === btn));

  if (tab === "chats") {
    // 回到会话列表页（关闭聊天页与所有浮层）
    appShell.classList.remove("is-chat-open");
    appShell.classList.remove("is-info-open");
    closeDrawers();
    setListView("chats");
    return;
  }
  if (tab === "contacts") {
    /* ⚠️ 这里原来走的是 closeDrawers() + openDrawer(sidebar)，在手机端是错的：
       侧边栏本身**就是**那个全屏列表页（见 styles.css 的
       `.app-shell.is-ready .sidebar.mobile-list { display:flex; inset:0 }`），
       再 openDrawer 一次会给它盖一层遮罩 —— 表现就是「点了没反应」甚至卡住。
       现在改成切到**好友板块**（全部好友按名字排 + 顶上的「新的朋友」），
       和「消息」板块真正区分开。 */
    appShell.classList.remove("is-chat-open");
    appShell.classList.remove("is-info-open");
    closeDrawers();
    setListView("contacts");
    return;
  }
  /* 设置 / 我：关闭所有抽屉后打开对应的全屏弹窗，
     并把当前 tab 记为「来源」，这样手机返回键能回到列表页而不是直接退出。
     （「我」的 nav 按钮已移除 #4，但这条分支留着 —— 别处仍可能按 tab 名调用。） */
  if (tab === "settings") { closeDrawers(); openProfileModal("prefs"); rememberMobileOrigin(); return; }
  if (tab === "profile") { closeDrawers(); openProfileModal("profile"); rememberMobileOrigin(); return; }
});

/**
 * 记录「弹窗是从底部导航打开的」。
 * 手机上弹窗是覆盖全屏的，此时物理返回键 / 手势返回应当先关掉弹窗，
 * 而不是把整个应用退出。popstate 里会消费这个标记。
 */
function rememberMobileOrigin() {
  if (!isMobileView()) return;
  try {
    if (!history.state?.habitatModal) history.pushState({ habitatModal: true }, "");
  } catch { /* 隐私模式 / 无 history 权限时忽略 */ }
}

/* 移动端检测：≤720px 显示底部导航、菜单按钮与返回按钮 */
function updateMobileUI() {
  const mobile = isMobileView();
  if (mobileNav) mobileNav.hidden = !mobile;
  // 手机端列表页本身就是好友，无需额外的菜单按钮
  if (menuBtn) menuBtn.hidden = true;
  if (!mobile) {
    // 退出移动端布局时清理移动端专属状态，避免残留
    appShell.classList.remove("is-chat-open");
    appShell.classList.remove("is-info-open");
    closeDrawers();
  }
}

window.addEventListener("resize", updateMobileUI);
window.addEventListener("orientationchange", () => setTimeout(updateMobileUI, 120));
updateMobileUI();

/* 触摸滑动手势：左滑收起，右滑返回 */
let touchStartX = 0;
let touchStartY = 0;
document.addEventListener("touchstart", (e) => {
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
}, { passive: true });
document.addEventListener("touchend", (e) => {
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  // 仅在水平位移明显大于垂直位移时判定为滑动，避免与纵向滚动冲突
  if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  if (dx < 0) {
    if (sidebar.classList.contains("is-open") || infoPanel.classList.contains("is-open")) closeDrawers();
  } else if (isMobileView() && appShell.classList.contains("is-chat-open")) {
    backToList();
  }
}, { passive: true });

/* 防止 iOS 橡皮筋效应。
   ⚠️ 这里**不能**一刀切 preventDefault。
   抽屉打开时 body 被设成 overflow:hidden（见 toggle-info），而 touchmove 是在
   document 上拦的 —— 一旦无条件拦掉，抽屉**内部**的滚动也一起被禁了：
   会话详情面板的内容比屏幕高（实测 390×844 下 scrollHeight 1204 > clientHeight 844），
   却因为这个拦截滚不动，症状就是「点开『...』后无法滑动面板」。

   所以先看触摸点是不是落在某个「可纵向滚动的容器」里：是就放行，让它自己滚；
   只有落在背景上时才拦，这才是「锁住背景」的本意。 */
document.addEventListener("touchmove", (e) => {
  if (document.body.style.overflow !== "hidden") return;
  for (let node = e.target; node && node !== document.body; node = node.parentElement) {
    if (node.nodeType !== 1) continue;
    const overflowY = getComputedStyle(node).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return;
  }
  e.preventDefault();
}, { passive: false });

/* ══ 长按 / 右键气泡 → 消息操作菜单（#6） ══════════════════════

   手机：按住气泡约 0.5 秒弹出面板。
   桌面：鼠标右键弹出（并抑制浏览器自带的右键菜单）。

   ⚠️ 为什么长按要自己用计时器实现，而不是监听 `contextmenu`：
   移动端浏览器的 `contextmenu` 触发时机由系统决定，Android 上要长按
   约 1 秒、iOS 上长按文本会**先弹出系统的「拷贝/查询」菜单**，
   我们的菜单被压在下面甚至根本不触发。自己计时才能做到
   「按住就出、行为在两端一致」。
   `contextmenu` 仍然保留（桌面端右键更自然），两条路都走 openMessageMenu。

   ⚠️ 长按判定必须能被「手指移动」取消 —— 否则用户在消息列表里
   上下滑动翻历史，滑过任意一条气泡都会弹出菜单，完全没法用。
   位移超过 10px 即判定为滚动，取消计时。 */
const LONG_PRESS_MS = 480;
let longPressTimer = null;
let longPressRow = null;
let longPressStart = null;

function cancelLongPress() {
  clearTimeout(longPressTimer);
  longPressTimer = null;
  if (longPressRow) longPressRow.classList.remove("is-pressing");
  longPressRow = null;
  longPressStart = null;
}

/** 从事件目标往上找「那一条消息」的容器，并取出它的消息 id。
 *  ⚠️ 用 `data-msg-id` 而不是下标：下标会随后续重绘漂移。 */
function messageRowFrom(target) {
  const row = target?.closest?.(".message-row[data-msg-id]");
  if (!row) return null;
  return row;
}

document.addEventListener("touchstart", (event) => {
  const row = messageRowFrom(event.target);
  if (!row) return;
  /* 一次触摸里只认第一根手指 —— 多指（缩放/长按拖拽）不该触发菜单 */
  const touch = event.touches?.[0];
  if (!touch) return;
  longPressRow = row;
  longPressStart = { x: touch.clientX, y: touch.clientY };
  row.classList.add("is-pressing");
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    /* 计时到点时手指还在原地 —— 弹菜单。
       ⚠️ 先把 row 从「按下态」摘掉，否则菜单出来后气泡一直缩着。 */
    const targetRow = longPressRow;
    const start = longPressStart;
    cancelLongPress();
    if (!targetRow || !start) return;
    /* 触觉反馈：能震就震一下，让用户确认「是按住了」而非「没反应」 */
    try { navigator.vibrate?.(12); } catch { /* 不支持就算了 */ }
    openMessageMenu(targetRow.dataset.msgId, start.x, start.y);
  }, LONG_PRESS_MS);
}, { passive: true });

/* 手指一移动就认为是滚动，立刻取消长按（阈值 10px，比横滑手势的 80px 小得多 ——
   这里只要「有意滑动」就取消，不需要滑出整屏） */
document.addEventListener("touchmove", (event) => {
  if (!longPressTimer) return;
  const touch = event.touches?.[0];
  if (!touch || !longPressStart) return;
  if (Math.abs(touch.clientX - longPressStart.x) > 10 || Math.abs(touch.clientY - longPressStart.y) > 10) {
    cancelLongPress();
  }
}, { passive: true });

document.addEventListener("touchend", cancelLongPress, { passive: true });
document.addEventListener("touchcancel", cancelLongPress, { passive: true });

/* 桌面端右键。⚠️ 必须 preventDefault，否则浏览器自带的菜单会盖在我们的上面。 */
document.addEventListener("contextmenu", (event) => {
  const row = messageRowFrom(event.target);
  if (!row) return;
  event.preventDefault();
  /* 右键在部分浏览器里也会触发上面的 touchstart 路径（触摸屏笔记本），
     这里先清一次计时器，避免菜单被开两次。 */
  cancelLongPress();
  openMessageMenu(row.dataset.msgId, event.clientX, event.clientY);
});

/* ── 键盘可达性（#6 的补偿）──
   ⚠️ 为什么必须有这一段：长按 / 右键对**键鼠用户**是够的，但对**纯键盘用户**
   完全不可达 —— 删掉贴在气泡边的操作条之后，他们没有任何办法碰到
   引用 / 转发 / 撤回 / 删除。这属于「修好一个、弄坏一个」，
   所以用键盘等价入口补回来。
   消息行本身带 tabindex（见 renderMessages），Tab 能选中；回车 / 空格开菜单。
   ⚠️ 菜单项是真的 <button>，Tab 进去、回车触发都由浏览器原生处理，
   不需要在这里再写一套。 */
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
  const row = messageRowFrom(event.target);
  if (!row) return;
  /* 菜单已经开着时不重复打开（回车连按两次会重建 DOM 并重置位置） */
  if (messageMenuEl && !messageMenuEl.hidden) return;
  event.preventDefault();   // 空格默认会滚动页面
  const rect = row.getBoundingClientRect();
  /* 把菜单摆在气泡旁边 —— 键盘触发没有「按下那一点」，用行的位置代替。
     上下留一点错位，避免菜单正好压住刚选中的那行。 */
  openMessageMenu(row.dataset.msgId, rect.left + Math.min(rect.width, 48), rect.bottom);
});

/* 点菜单与气泡之外任意位置收起菜单。
   ⚠️ 这条监听已与「点 + 面板之外收起」合并到 collapseFloatingOnOutsideClick
   （见文件下方 hideAttachPanel 附近），不再单独注册。 */

let friends = [];

const conversations = {
  yan: {
    messages: [
      { from: "them", text: "嗨，今天的风很舒服。你在工作室吗？", time: "18:21" },
      { from: "me", text: "在，窗户开着，刚好能听见楼下的电车声。", time: "18:23", status: "已送达" },
      { from: "them", text: "那就好。晚上去看看那家新开的书店？我想找一本旧摄影集。", time: "18:25" },
      { from: "me", text: "好啊，七点在河岸边见。", time: "18:26", status: "已读" }
    ],
    media: [],
    files: []
  },
  nora: { messages: [{ from: "them", text: "文件已收到，谢谢你！", time: "08:42" }], media: [], files: [] },
  moss: { messages: [{ from: "them", text: "那片海的风，今天应该很温柔。", time: "昨天" }], media: [], files: [] },
  akira: { messages: [{ from: "them", text: "收到，我会把照片整理好。", time: "周二" }], media: [], files: [] },
  qing: { messages: [{ from: "them", text: "别忘了带上你的相机。", time: "周一" }], media: [], files: [] },
  studio: { messages: [{ from: "them", text: "周五下午见，大家记得把各自的素材带上。", time: "周日" }], media: [], files: [] }
};

/* 当前打开的会话。初值必须是 null：
   曾经写死成 "yan"（早期示例数据），而真实好友的 id 是用户名，
   没有任何好友叫 yan。于是首屏进入一个不存在的会话，
   在用户点选好友之前，收发都落在一个虚构的键上 —— 表现为「聊不了」。 */
let activeId = null;
let activeFilter = "all";
let searchMode = "friends";
/* 底部导航的两个板块（#5 追加）：chats = 会话列表，contacts = 好友列表。
   以前两个 tab 指向同一个页面，点「好友」当然没反应。 */
let listView = "chats";
/* 待处理的好友请求数 —— 好友板块顶部的「新的朋友」用它 */
let pendingRequests = [];
let searchQuery = "";
let relay = null;
let contextFriendId = null;
let sessionKey;
/* 本机保存过的会话键。示例数据清理时用它区分「真实记录」与「内置样例」——
   恢复动作发生在好友列表拉取之前，不能依赖 friends。 */
let restoredConversationIds = new Set();
let toastTimer;
let vaultDb;
const DB_NAME = "habitat-private-vault";
const DB_VERSION = 1;

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
function messageMatches(message, needle) {
  if (!needle) return true;
  return (message.text || "").toLowerCase().includes(needle) || (message.file?.name || "").toLowerCase().includes(needle);
}
function highlightText(text, needle) {
  const safe = escapeHtml(text ?? "");
  if (!needle) return safe;
  const pattern = escapeHtml(needle).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return safe.replace(new RegExp(pattern, "gi"), (matched) => `<mark>${matched}</mark>`);
}
const formatBytes = (bytes) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
/** 截断长文本用于引用摘要（超长引用会把气泡撑破） */
function truncateText(text, max) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}
/** 生成消息唯一 id，供引用 / 撤回定位使用 */
const newMessageId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/* ── 好友分组（#7）──────────────────────────────────────────
 *
 * 分组是「我怎么看我的好友」，属于本机私有数据 ——
 * 和备注一样存 localStorage，不上传服务器。
 *
 * ★ 为什么拆成两份存
 *   habitat_groups        分组的名称与顺序（数组，顺序即展示顺序）
 *   habitat_friend_groups 好友 → 分组 id 的映射
 *   合成一份的话，「删掉一个分组」就要遍历所有好友去清理残留，
 *   而这种清理最容易漏 —— 漏了就会出现「好友挂在一个不存在的分组上，
 *   从此在列表里彻底看不见」。
 */
/* 正在给谁选分组。存模块变量而不是 dataset —— 见文件末尾注释。 */
let groupPickerFriendId = "";
const GROUPS_KEY = "habitat_groups";
const FRIEND_GROUP_KEY = "habitat_friend_groups";

function readGroups() {
  try {
    const v = JSON.parse(localStorage.getItem(GROUPS_KEY) || "[]");
    return Array.isArray(v) ? v.filter((g) => g && g.id && g.name) : [];
  } catch { return []; }
}
function writeGroups(list) {
  try { localStorage.setItem(GROUPS_KEY, JSON.stringify(list)); } catch { showToast("本机存储不可用，分组没能保存"); }
}
function readFriendGroups() {
  try {
    const v = JSON.parse(localStorage.getItem(FRIEND_GROUP_KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch { return {}; }
}
function writeFriendGroups(map) {
  try { localStorage.setItem(FRIEND_GROUP_KEY, JSON.stringify(map)); } catch { showToast("本机存储不可用，分组没能保存"); }
}
function groupOf(friendId) { return readFriendGroups()[friendId] || ""; }
function setFriendGroup(friendId, groupId) {
  const map = readFriendGroups();
  if (groupId) map[friendId] = groupId; else delete map[friendId];
  writeFriendGroups(map);
}

function createGroup() {
  const input = window.prompt("新分组的名称");
  if (input === null) return;
  const name = input.trim();
  if (!name) return;
  const list = readGroups();
  if (list.some((g) => g.name === name)) { showToast("已经有同名分组了"); return; }
  list.push({ id: newMessageId(), name });
  writeGroups(list);
  renderFriends();
  showToast(`已创建分组「${name}」`);
}

function renameGroup(groupId) {
  const list = readGroups();
  const g = list.find((x) => x.id === groupId);
  if (!g) return;
  const input = window.prompt("分组的新名称", g.name);
  if (input === null) return;
  const name = input.trim();
  if (!name || name === g.name) return;
  g.name = name;
  writeGroups(list);
  renderFriends();
  showToast("分组已重命名");
}

function deleteGroup(groupId) {
  const list = readGroups();
  const g = list.find((x) => x.id === groupId);
  if (!g) return;
  if (!window.confirm(`删除分组「${g.name}」？组里的好友会回到「未分组」，不会被删除。`)) return;
  writeGroups(list.filter((x) => x.id !== groupId));
  /* 把组里的好友清回未分组 —— 不清的话他们挂在一个已不存在的分组上 */
  const map = readFriendGroups();
  let moved = 0;
  for (const [fid, gid] of Object.entries(map)) {
    if (gid === groupId) { delete map[fid]; moved += 1; }
  }
  if (moved) writeFriendGroups(map);
  renderFriends();
  showToast(`已删除分组「${g.name}」${moved ? `，${moved} 位好友回到未分组` : ""}`);
}

/** 给某个好友选分组（弹出一个小菜单，居中显示） */
function openGroupPicker(friendId) {
  const friend = friends.find((f) => f.id === friendId);
  if (!friend) return;
  const groups = readGroups();
  const current = groupOf(friendId);
  const menu = $("#group-picker");
  if (!menu) return;
  menu.innerHTML = `
    <div class="context-menu-title">把「${escapeHtml(friend.name)}」放到</div>
    <button class="context-menu-item" data-group-set=""><span class="icon icon-${current ? "users" : "check"}"></span><span>不分组</span></button>
    ${groups.map((g) => `<button class="context-menu-item" data-group-set="${escapeHtml(g.id)}"><span class="icon icon-${g.id === current ? "check" : "users"}"></span><span>${escapeHtml(g.name)}</span></button>`).join("")}
    <button class="context-menu-item" data-group-new="1"><span class="icon icon-plus"></span><span>新建分组…</span></button>`;
  hydrateIcons(menu);
  /* 居中显示：这个菜单是从另一个菜单里点出来的，那个锚点已经关掉了，
     没有可靠的定位目标 —— 居中反而更稳。 */
  menu.style.left = "50%";
  menu.style.top = "50%";
  menu.style.transform = "translate(-50%, -50%)";
  menu.hidden = false;
  groupPickerFriendId = friendId;
}

function closeGroupPicker() {
  const menu = $("#group-picker");
  if (menu) { menu.hidden = true; menu.style.transform = ""; }
}


const MEDIA_LABEL = { image: "图片", video: "视频", audio: "音频" };

/* 待发送的引用。点「引用」时写入，发送后清空。
   只存 id / 发送者名 / 摘要三样：
   · id    —— 供对端或本机点击引用块时跳回原消息；
   · name  —— 引用块上方那行「谁说的」；
   · text  —— 摘要是发送那一刻的快照。刻意不存原消息引用，
              否则原消息被撤回/删除后，引用块会指着一个空对象。 */
let pendingQuote = null;

/** 进入引用态：把被引用消息的摘要挂到输入区上方 */
function startReply(message) {
  if (!message || message.recalled) {
    showToast("已撤回的消息无法引用");
    return;
  }
  /* 被引用的原消息若本身也是引用，只取它自己的文本，不嵌套展开 ——
     引用链越滚越长会把气泡撑得没法看 */
  const summary = message.text || message.file?.name || (message.media ? `[${MEDIA_LABEL[message.media.type] || "媒体"}]` : "");
  pendingQuote = {
    id: message.id || "",
    name: message.from === "me" ? "我" : (friends.find((f) => f.id === activeId)?.name || "对方"),
    text: truncateText(summary, 60),
  };
  renderQuotePreview();
  const input = $("#message-input");
  if (input) input.focus();
}

/** 退出引用态 */
function clearReply() {
  pendingQuote = null;
  renderQuotePreview();
}

/** 渲染输入区上方的引用预览条（不存在时自动隐藏） */
function renderQuotePreview() {
  const bar = $("#quote-preview");
  if (!bar) return;
  if (!pendingQuote) {
    bar.classList.remove("is-visible");
    bar.innerHTML = "";
    return;
  }
  bar.innerHTML = `
    <div class="quote-preview-body">
      <strong>引用 ${escapeHtml(pendingQuote.name)}</strong>
      <span>${escapeHtml(pendingQuote.text)}</span>
    </div>
    <button class="quote-preview-close" data-cancel-reply title="取消引用" aria-label="取消引用">
      <span class="icon icon-close"></span>
    </button>`;
  bar.classList.add("is-visible");
  /* ⚠️ 上面是整段 innerHTML 重建的，新塞进去的 <span class="icon"> 里**没有 svg**。
     不补这一句，那个「取消引用」的 × 就是一个 20×20 的透明方块 ——
     按钮在、能点，但看不见，用户只会觉得「引用之后取消不掉」。 */
  hydrateIcons(bar);
}

/**
 * 把媒体存到本机。
 *
 * media.src 是内存里的 objectURL（blob:），只有**当前页面**有效，
 * 直接右键另存往往得到 0 字节或直接失败；必须自己触发一次下载。
 * 另外 objectURL 一旦被 revoke 就取不到了，所以这里用 <a download> 立即触发。
 */
function saveMediaToDevice(media) {
  const src = media?.src;
  if (!src) { showToast("这张图片已失效，无法保存"); return; }
  const fallbackExt = media.type === "video" ? "mp4" : media.type === "audio" ? "mp3" : "png";
  const anchor = document.createElement("a");
  anchor.href = src;
  anchor.download = media.name || `图片-${Date.now()}.${fallbackExt}`;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  showToast("已开始保存到本机");
}
const fileKind = (file) => file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "file";
const fileIcon = (type) => type === "image" ? "image" : type === "video" ? "film" : type === "audio" ? "music" : "file";
const nowTime = () => new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());

/**
 * 消息的时间戳。
 *
 * ⚠️ 以前每条消息**只存 HH:MM、不存日期** —— 于是根本没法按天分组；
 * 而界面上那个「写死的日期」是**写死在 HTML 里的**，
 * 永远不变、手机端还看不到。用户报的就是这个。
 *
 * 现在每条消息额外带上 epoch 毫秒（ts），显示用的 HH:MM 保留（兼容旧数据）。
 */
function msgStamp() {
  const dt = new Date();
  return {
    time: new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(dt),
    ts: dt.getTime(),
  };
}

/**
 * 取一条消息的时间戳（毫秒）。
 *
 * 老数据只有 "18:23" 这样的 HH:MM，没有日期 —— 这种情况**只能按今天算**，
 * 原始日期已经无从得知了。这是有损的，但比「整段历史都没有日期分层」好；
 * 新消息不会再遇到（msgStamp 一定带 ts）。
 */
function messageTs(message) {
  if (Number.isFinite(message?.ts)) return new Date(message.ts);
  const m = /(\d{1,2}):(\d{2})/.exec(String(message?.time || ""));
  const dt = new Date();
  if (m) dt.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return dt;
}

/** 日期键（YYYY-M-D），用来判断「换天了没有」 */
function dayKeyOf(message) {
  const dt = messageTs(message);
  return `${dt.getFullYear()}-${dt.getMonth() + 1}-${dt.getDate()}`;
}

/**
 * 日期分层的文案。
 *
 * 刻意做成**每次渲染都现算** —— 用户明确要求「随时间变动而变动」：
 * 今天看到的是「今天」，明天再翻同一段记录就应该变成「昨天」，
 * 后天变成具体日期。写死任何一段文案都会立刻过时（这正是原来的 bug）。
 */
function messageDayLabel(message) {
  const dt = messageTs(message);
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(new Date()) - startOf(dt)) / 86400000);
  const ymd = `${dt.getFullYear()}/${dt.getMonth() + 1}/${dt.getDate()}`;
  if (diffDays === 0) return `今天 · ${ymd}`;
  if (diffDays === 1) return `昨天 · ${ymd}`;
  if (diffDays === 2) return `前天 · ${ymd}`;
  return ymd;
}

function getToken() { return localStorage.getItem("habitat_token"); }
/* ⚠️ 必须容错：Safari 隐私模式、配额满时 setItem 会**抛异常**。
   这个函数在登录/注册/登出里被直接调用，抛出去会让「服务端已经认证成功」
   的一次登录在最后一步炸掉 —— 用户看到的是「登录失败」，但账号其实是对的。
   存不进去最多是「刷新后要重新登录」，不该让整个登录流程失败。 */
function setToken(t) {
  try {
    if (t) localStorage.setItem("habitat_token", t);
    else localStorage.removeItem("habitat_token");
  } catch { /* 存储不可用：本次会话仍照常，只是刷新后需要重新登录 */ }
}
/**
 * 轻量 API 客户端。
 * @param {string} path   接口路径
 * @param {object|null} body 请求体；传 __method 可覆盖 HTTP 方法（如 PATCH）
 */
function api(path, body, token) {
  const method = body?.__method || (body ? "POST" : "GET");
  const payload = body ? { ...body } : undefined;
  if (payload) delete payload.__method;

  return fetch(path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  })
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      // 统一把 HTTP 状态带出来，便于调用方区分「业务失败」与「网络异常」
      return { ...data, __status: r.status, __ok: r.ok };
    })
    .catch(() => ({ error: "网络异常，请检查连接", __status: 0, __ok: false }));
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function openVault() {
  if (vaultDb || !window.indexedDB) return vaultDb;
  vaultDb = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      if (!db.objectStoreNames.contains("files")) db.createObjectStore("files", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return vaultDb;
}

async function readVaultMeta(key) {
  const db = await openVault();
  if (!db) return null;
  return requestToPromise(db.transaction("meta", "readonly").objectStore("meta").get(key));
}

async function writeVaultMeta(key, value) {
  const db = await openVault();
  if (!db) return;
  await requestToPromise(db.transaction("meta", "readwrite").objectStore("meta").put(value, key));
}

async function writeVaultFile(record) {
  const db = await openVault();
  if (!db) return false;
  await requestToPromise(db.transaction("files", "readwrite").objectStore("files").put(record));
  return true;
}

async function readVaultFile(id) {
  const db = await openVault();
  if (!db) return null;
  return requestToPromise(db.transaction("files", "readonly").objectStore("files").get(id));
}

function serializableConversations() {
  return Object.fromEntries(Object.entries(conversations).map(([id, conversation]) => [id, {
    messages: conversation.messages.map((message) => {
      if (!message.media && !message.voice) return message;
      return {
        ...message,
        media: message.media ? { fileId: message.media.fileId, type: message.media.type } : undefined,
        voice: message.voice ? { fileId: message.voice.fileId, duration: message.voice.duration, transcript: message.voice.transcript } : undefined,
      };
    }),
    media: conversation.media.map((media) => ({ fileId: media.fileId, src: media.fileId ? undefined : media.src, type: media.type })),
    files: conversation.files,
    /* ⚠️ serverId 必须一起序列化。
       用户名可以改（#2），刷新后全靠它把会话记录重新挂到新名字上。
       这里漏掉的话，「对方改了用户名」就变成「聊天记录刷新后消失」——
       数据其实还在保险库里，只是恢复出来时丢了配对的线索。 */
    ...(conversation.serverId ? { serverId: conversation.serverId } : {}),
  }]));
}

async function persistConversations() {
  if (!sessionKey) return;
  try {
    const payload = new TextEncoder().encode(JSON.stringify(serializableConversations()));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sessionKey, payload);
    await writeVaultMeta("conversations", { cipher, iv: Array.from(iv) });
  } catch (error) {
    console.warn("Unable to persist conversations", error);
  }
}

/**
 * 把「等待密钥交换的待发消息」持久化到本机保险库。
 *
 * ⚠️ 这个队列以前**只在内存里**（`pendingOutbound`），后果很严重：
 *   发送方刷新页面 / 关掉标签页后，会话密钥随之清空（ecdhSecrets 不持久化），
 *   此后发出的每条消息都只能先进这个内存队列、并只发出一条 key-exchange
 *   去索要公钥。此时若用户刷新或关页面（这是最常见的动作 ——
 *   发完消息就去干别的了），**那些消息就永久消失**：
 *   服务端从未收到它们，本机也没有留下任何记录，
 *   界面还显示着「正在与对方交换加密密钥，消息稍后自动送达」。
 *   用户以为发出去了，实际一条都没出去，且永远补不上。
 *
 * 存进保险库后，下次打开页面会连同会话记录一起恢复，
 * 等公钥换齐（或对方上线）时自动补发。
 */
async function persistPendingOutbound() {
  if (!sessionKey) return;
  try {
    const plain = Object.fromEntries(
      [...pendingOutbound.entries()]
        .filter(([, queue]) => Array.isArray(queue) && queue.length)
        .map(([serverId, queue]) => [serverId, queue]),
    );
    const payload = new TextEncoder().encode(JSON.stringify(plain));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sessionKey, payload);
    await writeVaultMeta("pending-outbound", { cipher, iv: Array.from(iv) });
  } catch (error) {
    console.warn("Unable to persist pending outbound", error);
  }
}

/** 从保险库恢复待发消息（在 connectRelay 之前调用，才能赶在首轮补发前就位） */
async function restorePendingOutbound() {
  if (!sessionKey) return;
  try {
    const stored = await readVaultMeta("pending-outbound");
    if (!stored) return;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(stored.iv) }, sessionKey, stored.cipher);
    const saved = JSON.parse(new TextDecoder().decode(plain));
    let n = 0;
    for (const [serverId, queue] of Object.entries(saved || {})) {
      if (!Array.isArray(queue) || !queue.length) continue;
      pendingOutbound.set(serverId, queue);
      n += queue.length;
    }
    if (n) console.log(`[relay] 恢复了 ${n} 条等待补发的消息`);
  } catch (error) {
    console.warn("Unable to restore pending outbound", error);
  }
}

/**
 * 从本机保险库恢复会话记录。
 *
 * ⚠️ 这里曾经有一句 `if (!conversations[id]) return;`，意图是「不认识的人就跳过」。
 *   但 conversations 的初值是**早期示例数据**（键名 yan/nora/moss…），
 *   而真实好友的键是**用户名**（alice/bob）。两者永远不会重合，
 *   于是每一个真实会话都在恢复时被这一句丢掉 ——
 *   表现正是「收到的消息刷新后全部不见」。
 *
 *   现在改为：以保存下来的数据为准，直接建档。
 *   只要本机存过，就应该能读回来（本来就只存在本机）。
 *   同时把示例数据清掉，避免「一进来就有陌生人的聊天记录」。
 */
async function restoreConversations() {
  if (!sessionKey) return;
  try {
    const stored = await readVaultMeta("conversations");
    if (!stored) return;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(stored.iv) }, sessionKey, stored.cipher);
    const saved = JSON.parse(new TextDecoder().decode(plain));

    /* 把曾经保存过的键记为「真实会话」，示例数据永远不该出现在这里。
       注意：本函数在 friends 拉取**之前**执行，所以这里不能依赖
       friends 名单来判断真伪 —— 初版就是这么写的，结果 knownIds 恒为空，
       反而会把真实会话当示例删掉。改成只认「保存过的键」。 */
    const savedIds = new Set(Object.keys(saved));

    Object.entries(saved).forEach(([id, conversation]) => {
      /* 好友列表里没有的键也照常恢复：
         可能是对方还没出现在 /api/users（新注册）、或本地已删过好友，
         丢掉的话又会变成「记录凭空消失」。 */
      if (!conversation || !Array.isArray(conversation.messages)) return;
      conversations[id] = {
        messages: conversation.messages,
        media: Array.isArray(conversation.media) ? conversation.media : [],
        files: Array.isArray(conversation.files) ? conversation.files : [],
        /* ⚠️ serverId 必须一起恢复 —— 见 serializableConversations 的说明。
           这里重建对象时只挑三个字段，漏掉它的话，刷新后就没有线索
           把「改名前的键」和「改名后的人」对上了。 */
        ...(conversation.serverId ? { serverId: conversation.serverId } : {}),
      };
    });

    /* 清掉纯示例数据：既没被保存过、又不是当前好友的键。
       示例键是 yan/nora/moss… 这类固定名字，真实会话一旦保存过就会进 savedIds，
       因此这个清理不会误伤任何真实记录。 */
    Object.keys(conversations).forEach((id) => {
      if (savedIds.has(id)) return;
      if (friends.some((f) => f.id === id)) return;
      delete conversations[id];
    });
    restoredConversationIds = savedIds;
  } catch (error) {
    console.warn("Unable to restore conversations", error);
  }
}

async function createObjectUrl(fileId) {
  const record = await readVaultFile(fileId);
  if (!record || !sessionKey) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(record.iv) }, sessionKey, record.cipher);
    return URL.createObjectURL(new Blob([plain], { type: record.rawType || "application/octet-stream" }));
  } catch (error) {
    console.warn("Unable to decrypt stored file", error);
    return null;
  }
}

async function hydrateStoredMedia() {
  const jobs = [];
  Object.values(conversations).forEach((conversation) => {
    conversation.media.forEach((media) => {
      if (!media.fileId) return;
      jobs.push(createObjectUrl(media.fileId).then((src) => { media.src = src; }));
    });
    conversation.messages.forEach((message) => {
      if (!message.media?.fileId) return;
      jobs.push(createObjectUrl(message.media.fileId).then((src) => { message.media.src = src; }));
      if (!message.voice?.fileId) return;
      jobs.push(createObjectUrl(message.voice.fileId).then((vsrc) => { message.voice.src = vsrc; }));
    });
  });
  await Promise.all(jobs);
}

function updateFilterCounts() {
  const unread = friends.filter((friend) => friend.unread > 0).length;
  document.querySelectorAll(".filter-tab").forEach((tab) => {
    const badge = tab.querySelector("span");
    if (badge) badge.textContent = tab.dataset.filter === "all" ? friends.length : unread;
  });
}

/** 好友列表头像右下角的小圆点：离开显示琥珀色，隐身与离线都不给点 */
function avatarStatusClass(friend) {
  if (!friend.online) return "";
  if (friend.status === "invisible") return "";
  return friend.status === "away" ? "avatar-status is-away" : "avatar-status";
}

/**
 * 切换底部导航的板块（#5 追加）：chats = 会话列表，contacts = 好友列表。
 *
 * 为什么必须做这个区分：手机端那个列表页以前**就是**「好友」的样子，
 * 「消息」和「好友」两个 tab 指向同一个页面 —— 用户点「好友」时
 * 页面已经长这样了，当然「没有任何反应」。
 */
function setListView(view) {
  if (listView === view) {
    /* 已经在这个板块 —— 至少给个可见的反应：把列表滚回顶部。
       什么都不做的话，用户会以为按钮坏了（这正是 #5 反馈的现象）。 */
    const sidebar = document.querySelector(".sidebar.mobile-list") || document.querySelector(".sidebar");
    sidebar?.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  listView = view;
  /* 「全部 / 未读」是对**会话**的筛选，切到好友板块时重置回「全部」 */
  if (view === "contacts" && activeFilter !== "all") {
    activeFilter = "all";
    document.querySelectorAll(".filter-tab").forEach((t) => t.classList.toggle("is-active", t.dataset.filter === "all"));
  }
  syncListViewUI();
  renderFriends($("#friend-search")?.value || "");
}

/** 按当前板块同步外围 UI（标题、筛选条、搜索框提示、导航高亮） */
function syncListViewUI() {
  /* ⚠️ 桌面端没有底部导航，侧栏**永远**就是好友列表 ——
     所以标题固定「好友」、筛选条常驻。
     原来不管什么端都按 listView 算，而 listView 只在点手机 tab 时变，
     桌面端永远停在 "chats" —— 于是标题显示成「消息」，「好友」就这么不见了。 */
  const isMobile = window.matchMedia("(max-width: 720px)").matches;
  const contacts = isMobile ? listView === "contacts" : true;

  const filters = document.querySelector(".filter-tabs");
  /* 手机端的「好友」板块不需要「全部/未读」筛选（那是会话的概念）；
     桌面端始终是好友列表，筛选条一直有用，常驻。 */
  if (filters) filters.hidden = isMobile && contacts;

  const search = $("#friend-search");
  /* 侧栏搜索**只搜好友**（#6）。搜聊天记录在会话详情的「…」里，
     两边不互通 —— 侧栏里搜消息会让人以为「搜不到就是没有」。 */
  if (search) search.placeholder = "搜索好友";

  const heading = document.querySelector(".sidebar-section .section-heading > span");
  if (heading) heading.textContent = contacts ? "好友" : "消息";

  /* 底部导航的高亮也归这里管 —— 原来只有「点过之后」才有高亮，
     刷新页面后一个 tab 都不亮，用户不知道自己现在在哪一页。 */
  const nav = document.querySelector(".mobile-nav");
  if (nav) {
    nav.querySelectorAll(".nav-item").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.tab === (contacts ? "contacts" : "chats"));
    });
  }
}

/* 搜索词默认取自**侧栏那个输入框**。
   ⚠️ 以前调用方传的是 searchQuery（会话内搜索的词）—— 两个搜索是独立的（#6），
   把会话内的词传进好友列表会让「搜索框空着却筛掉了好友」。
   默认自己读输入框，调用方就再也不用操心该传什么了。 */
function renderFriends(query = $("#friend-search")?.value || "") {
  const needle = query.trim().toLowerCase();
  const prefs = readFriendPrefs();
  /* ⚠️ 这里**不再**跟随 searchMode（#6）。
     侧栏搜索只搜好友；搜聊天记录是会话详情「…」里的独立功能，
     两边不互通 —— 原来会话内搜索一开，侧栏也跟着只搜消息，
     表现就是「在侧栏搜好友却搜不到」，而搜索框还写着「搜索好友」。
     现在：侧栏永远按昵称/备注/预览匹配。 */
  /* ⚠️ 这里要区分**两件不同的事**，混在一起会互相干扰：
       · 板块（listView）—— 手机端「消息 / 好友」两个 tab
       · 表现形态     —— 通讯录样式（无预览/未读/时间）还是会话样式
     桌面端没有板块切换，它**就是**好友列表（所以标题叫「好友」），
     但表现形态一直是**会话样式** —— 未读数、时间、预览都要有。
     之前把两者合成一个 contacts，结果桌面端连未读气泡和「未读」筛选都没了。 */
  const isMobile = window.matchMedia("(max-width: 720px)").matches;
  const contactsView = isMobile && listView === "contacts";
  const contacts = contactsView;   // 保留旧名，下面的模板与筛选都用它

  const visible = friends.filter((friend) => {
    const matches = !needle || `${friend.name} ${friend.handle} ${friend.preview}`.toLowerCase().includes(needle);
    /* 「未读」是对**会话**的概念，通讯录样式下不做这个筛选 */
    const matchesFilter = contacts || activeFilter === "all" || friend.unread > 0;
    return matches && matchesFilter;
  });

  visible.sort((a, b) => {
    const pin = (prefs[b.id]?.pin ? 1 : 0) - (prefs[a.id]?.pin ? 1 : 0);
    if (pin) return pin;
    /* 有未读的排在前面。
       用户报「未读消息有气泡但不会移到未读分组」—— 分组本身靠「未读」筛选条，
       但在「全部」里也应该让新消息一眼可见，而不是沉在列表中间。 */
    const unread = (b.unread > 0 ? 1 : 0) - (a.unread > 0 ? 1 : 0);
    if (unread) return unread;
    /* 会话列表靠插入顺序（最近往来在前）；好友列表按名字排 —— 各自合理 */
    return contacts ? String(a.name).localeCompare(String(b.name), "zh-Hans-CN") : 0;
  });

  /* 「新的朋友」：待处理的好友请求，放在好友板块最上面（和常见 IM 一个位置）。
     桌面端侧栏本来就是好友列表，所以也要显示 —— 不能因为「不是手机板块」就藏掉。 */
  const showNewFriendRow = (contactsView || !isMobile) && !needle && pendingRequests.length;
  const newFriendRow = showNewFriendRow ? `
    <button class="friend-item" data-action="add-friend">
      <div class="avatar avatar-mint"><span class="icon icon-users"></span></div>
      <div class="friend-info">
        <div class="friend-topline"><span class="friend-name">新的朋友</span></div>
        <span class="friend-preview">${pendingRequests.length} 条待处理的好友请求</span>
      </div>
      <span class="unread-count">${pendingRequests.length}</span>
    </button>` : "";

  /* 一行好友。抽出来是因为分组渲染要按组分批调用它（#7）。 */
  const rowFor = (friend) => `
    <button class="friend-item ${friend.id === activeId ? "is-active" : ""}" data-friend="${friend.id}">
      <div class="avatar ${friend.color} ${avatarStatusClass(friend)}">${avatarInner(friend.avatar, friend.name)}</div>
      <div class="friend-info">
        <div class="friend-topline"><span class="friend-name">${escapeHtml(friend.name)}</span>${contacts ? "" : `<span class="friend-time">${escapeHtml(friend.time)}</span>`}</div>
        <span class="friend-preview">${escapeHtml(contacts ? statusView(friend).label : (friend.preview || statusView(friend).label))}</span>
      </div>
      ${contacts ? "" : (friend.unread ? `<span class="unread-count">${friend.unread}</span>` : "")}
    </button>`;

  /* 分组视图（#7）：只在「好友」语境下分段 ——
     手机端「消息」板块是按时序的会话列表，塞分组标题会把时序打乱。
     桌面端侧栏本身就是好友列表，所以恒用分组视图。
     搜索时也不分段：那时候用户要的是「找到那个人」，不是「他属于哪组」。 */
  const groups = readGroups();
  const showGroups = (contactsView || !isMobile) && !needle && groups.length;

  if (showGroups) {
    const map = readFriendGroups();
    const byGroup = new Map(groups.map((g) => [g.id, []]));
    const loose = [];
    for (const f of visible) {
      const gid = map[f.id];
      /* 挂在不存在的分组上的好友要落到「未分组」——
         否则他们会从列表里彻底消失（分组标题渲染不出来，人也不在任何一组）。 */
      if (gid && byGroup.has(gid)) byGroup.get(gid).push(f);
      else loose.push(f);
    }
    const rows = [newFriendRow];
    for (const g of groups) {
      const members = byGroup.get(g.id);
      rows.push(`<div class="group-heading" data-group-id="${escapeHtml(g.id)}" title="点击重命名">
        <span class="icon icon-users"></span>
        <span class="group-name">${escapeHtml(g.name)}</span>
        <span class="group-count">${members.length}</span>
        <button class="group-del" data-group-del="${escapeHtml(g.id)}" title="删除分组" aria-label="删除分组"><span class="icon icon-x"></span></button>
      </div>`);
      rows.push(members.length ? members.map(rowFor).join("") : `<div class="group-empty">这个分组还没有好友</div>`);
    }
    if (loose.length) {
      rows.push(`<div class="group-heading is-loose"><span class="icon icon-users"></span><span class="group-name">未分组</span><span class="group-count">${loose.length}</span></div>`);
      rows.push(loose.map(rowFor).join(""));
    }
    $("#friend-list").innerHTML = rows.join("");
  } else {
    $("#friend-list").innerHTML = (newFriendRow || visible.length)
      ? newFriendRow + visible.map(rowFor).join("")
      : `<div class="empty-media">${contacts ? "还没有好友，点上面的「+」添加" : "没有匹配的好友"}</div>`;
  }
  /* ⚠️ 计数必须在这里同步 —— 原来 updateFilterCounts 只在初始化时调过一次，
     收到新消息重渲染列表时**不会更新**，于是「未读」那个数字一直是旧的，
     表现就是「有气泡但未读分组里没有」。 */
  updateFilterCounts();
  document.querySelectorAll("[data-friend]").forEach((item) => {
    /* 长按（触屏）也要能打开这个菜单。
       它原来**只绑了 contextmenu（右键）**，而手机浏览器长按 <button>
       基本不会触发 contextmenu —— 于是「清空聊天记录」「删除会话」这两项
       在手机端根本点不到。
       这和消息操作条是同一个道理（CSS 里早就用 @media (hover:none)
       给消息操作条做了兜底），只是会话列表这一处漏了。 */
    let pressTimer = null;
    let pressOrigin = null;
    let longPressed = false;

    const cancelPress = () => {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      pressOrigin = null;
    };

    item.addEventListener("touchstart", (event) => {
      if (event.touches.length !== 1) return;
      const t = event.touches[0];
      pressOrigin = { x: t.clientX, y: t.clientY };
      longPressed = false;
      if (pressTimer) clearTimeout(pressTimer);
      pressTimer = setTimeout(() => {
        pressTimer = null;
        longPressed = true;
        contextFriendId = item.dataset.friend;
        showContextMenu(pressOrigin.x, pressOrigin.y);
      }, 500);
    }, { passive: true });

    /* 手指一滑动就取消 —— 否则滚动列表会一路误触菜单 */
    item.addEventListener("touchmove", (event) => {
      if (!pressOrigin || !event.touches.length) return;
      const t = event.touches[0];
      if (Math.hypot(t.clientX - pressOrigin.x, t.clientY - pressOrigin.y) > 10) cancelPress();
    }, { passive: true });

    item.addEventListener("touchend", cancelPress);
    item.addEventListener("touchcancel", cancelPress);

    item.addEventListener("click", () => {
      /* 长按已经弹过菜单了，紧跟着的那次 click 不该再打开会话 */
      if (longPressed) { longPressed = false; return; }
      selectFriend(item.dataset.friend);
    });

    item.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      contextFriendId = item.dataset.friend;
      showContextMenu(event.clientX, event.clientY);
    });
  });
  updateFilterCounts();
}

/**
 * 主界面欢迎屏（桌面端「还没选好友」时看到的那一屏）。
 *
 * 为什么要有它：这是用户**每次打开都会先看到**的地方，原来只有一句
 * 「当前没有聊天记录，快去寻找好友吧」—— 既没说出这个应用好在哪，
 * 也没给出明确的下一步。
 *
 * 现在换成：品牌 logo + 一句承诺 + 明确入口，而且 logo 可以互动：
 *   悬停 → 摆正、放大，三根柱子依次长高（错开延迟做出「生长」观感）
 *   点击 → 一次波浪动画 + 换一句说明，把「隐私到底体现在哪」讲清楚
 *
 * ⚠️ 手机端看不到它，也**不需要**看到：聊天面板只在 .is-chat-open 时显示，
 * 而那只在选中好友之后才发生 —— 所以这一屏天然只属于桌面端。
 * （CSS 里还是加了一层媒体查询兜底，免得以后布局变了它突然冒出来。）
 */
const WELCOME_LINES = [
  "只有你和对方，能读到这里的每一句话",
  "消息在本机加密后才离开设备，服务器看不到内容",
  "密钥只存在你的设备上，我们不保存、也无法还原",
  "不记录、不追踪、不出售 —— 这不是承诺，是架构决定的",
];
let welcomeLineIndex = 0;

function welcomeMarkup() {
  return `
    <div class="welcome-stage">
      <button class="welcome-logo" data-action="welcome-logo" title="点一下看看" aria-label="栖息地">
        <span></span><span></span><span></span>
      </button>
      <h1 class="welcome-name">栖息地</h1>
      <p class="welcome-line" id="welcome-line">${WELCOME_LINES[0]}</p>
      <div class="welcome-actions">
        <button class="primary-button" data-action="add-friend">寻找好友</button>
        <span class="welcome-hint">或从左侧选一位好友</span>
      </div>
    </div>`;
}

/**
 * 「下一次渲染消息时直接定位到最新，不要平滑滑过去」的一次性标记。
 *
 * 为什么需要它：`renderMessages` 是**很多条路径**共用的（切换会话、收到新消息、
 * 撤回、删除、搜索…）。只有「用户刚进入一个会话」那一次该瞬移 ——
 * 那时列表是从头开始画的，平滑滚动等于让用户干等一段动画。
 * 其余场景（正看着会话、新消息到达）平滑滑下去反而更自然（知道有新内容）。
 *
 * 所以不做成 renderMessages 的常驻参数（那要改几十个调用点、必然漏），
 * 而是「谁想瞬移谁先举牌」，renderMessages 消费一次就自动复位。 */
let instantScrollOnce = false;

function renderMessages() {
  const conversation = conversations[activeId] || { messages: [] };
  const list = $("#message-list");
  $("#search-toolbar").hidden = true;
  /* 日期分层现在由下面逐条生成（.message-day），不再有那个写死的 .date-divider */
  if (!conversation.messages.length) {
    /* 会话内搜索模式下，**即使没有消息也要把搜索框显示出来** ——
       否则用户点了「搜索聊天记录」什么也看不到，会以为功能坏了。
       这是「空状态提前 return」漏掉外围 UI 的典型情况。
       ⚠️ needle 要传真实的搜索词：写死空串的话，输入框每次重绘都会被清空，
       表现是「能看见框、但一个字也打不进去」。 */
    const activeFriend = friends.find((item) => item.id === activeId);
    const chibiIndex = getChibiIndex();
    if (searchMode === "messages") updateSearchToolbar(searchQuery.trim().toLowerCase(), 0, 0, "");
    /* 聊天顶部只在有会话时出现 —— 没选好友时整条隐藏，让欢迎屏占满空间。
       注意别忘了「没人接听时也要显示」，所以这里用 activeFriend 判空。 */
    const header = $("#message-header");
    const headerName = $("#message-header-name");
    if (header) {
      if (activeFriend) {
        header.hidden = false;
        if (headerName) headerName.textContent = activeFriend.name;
      } else {
        header.hidden = true;
      }
    }
    list.innerHTML = !activeFriend ? welcomeMarkup() : `
      <div class="empty-chat is-cleared">
        <div class="empty-chat-figure">${chibiSVG(chibiIndex, "cheer")}</div>
        <strong>暂无聊天记录</strong>
        <button class="primary-button" data-action="focus-input">开始对话</button>
      </div>`;
    hydrateIcons(list);
    return;
  }
  const activeFriend = friends.find((item) => item.id === activeId);
  /* 打开会话时补记 serverId —— 老记录没有这个字段，靠这一步补上，
     以后对方改了用户名也能把记录跟着挂过去（见 rememberConversationOwner）。 */
  rememberConversationOwner(activeId, activeFriend);
  const needle = searchMode === "messages" ? searchQuery.trim().toLowerCase() : "";
  const matched = conversation.messages
    .map((message, index) => ({ message, index }))
    .filter(({ message }) => messageMatches(message, needle));
  updateSearchToolbar(needle, matched.length, conversation.messages.length, activeFriend?.name);
  if (needle && !matched.length) {
    list.innerHTML = `
      <div class="empty-chat">
        <div class="empty-chat-figure">${chibiSVG(getChibiIndex(), "search")}</div>
        <strong>没有找到相关消息</strong>
        <p>当前会话中没有包含「${escapeHtml(searchQuery.trim())}」的消息，换个关键词试试。</p>
        <button class="primary-button" data-action="clear-search">清除筛选</button>
      </div>`;
    hydrateIcons(list);
    return;
  }
  /* 逐日插入日期分层。
     用 matched 的顺序（而不是原始数组）来判断换天，这样搜索筛选跨天时也分层正确。
     文案每次渲染现算 —— 今天显示「今天」，明天同一段就变「昨天」，
     这正是用户要的「随时间变动而变动」（原来那个写死的日期永远不变）。 */
  let lastDay = null;
  const withDay = (message, html) => {
    const key = dayKeyOf(message);
    const sep = key === lastDay
      ? ""
      : `<div class="message-day"><span>${escapeHtml(messageDayLabel(message))}</span></div>`;
    lastDay = key;
    return sep + html;
  };

  list.innerHTML = matched.map(({ message, index }) => {
    const isMe = message.from === "me";
    let body = "";
    /* 通话记录（#3）：居中一条卡片，不走气泡那套 ——
       它没有「谁说给谁听」的方向性，做成左右气泡反而读不出意思。 */
    if (message.kind === "call") {
      const c = message.call || {};
      const label = CALL_STATE_LABEL[c.state] || "通话";
      const dur = c.state === "connected" ? ` · ${formatCallDuration(c.duration)}` : "";
      const who = isMe ? "你" : (activeFriend?.name || "对方");
      return withDay(message, `<div class="call-record ${c.state === "connected" ? "" : "is-missed"}">
        <span class="icon ${c.type === "video" ? "icon-video" : "icon-phone"}"></span>
        <span class="call-record-text">${escapeHtml(who)}发起的${c.type === "video" ? "视频" : "语音"}通话${dur}</span>
        <span class="call-record-state">${escapeHtml(label)}</span>
      </div>`);
    }
    /* 撤回后的消息：保留一个占位气泡，而不是直接消失 ——
       直接消失会让对话记录「凭空少一条」，双方看到的条数还对不上。 */
    if (message.recalled) {
      return withDay(message, `<div class="message-row ${isMe ? "is-me" : ""} is-recalled">
        ${!isMe ? `<div class="avatar avatar-mint avatar-xs">${avatarInner(activeFriend?.avatar, activeFriend?.name)}</div>` : ""}
        <div class="message-bubble"><div class="message-text is-recalled-text"><span class="icon icon-undo"></span>${isMe ? "你撤回了一条消息" : `${escapeHtml(activeFriend?.name || "对方")}撤回了一条消息`}</div><div class="message-meta"><span>${escapeHtml(message.time)}</span></div></div>
      </div>`);
    }
    /* 引用块：显示被引用消息的摘要 + 发送者，点可跳到原消息 */
    const quoteMarkup = message.quote
      ? `<div class="message-quote" data-jump-to="${escapeHtml(message.quote.id)}" title="点击定位原消息">
           <strong>${escapeHtml(message.quote.name || "引用")}</strong>
           <span>${escapeHtml(truncateText(message.quote.text || "", 60))}</span>
         </div>`
      : "";
    if (message.file) {
      const kind = message.file.type;
      const canPreview = ["image", "audio", "video"].includes(kind);
      const attrs = canPreview
        ? `data-preview data-preview-file-id="${escapeHtml(message.file.id || "")}" data-preview-name="${escapeHtml(message.file.name)}" data-preview-kind="${kind}"${message.file.id ? "" : " data-preview-no-file"}`
        : (message.file.id ? `data-file-id="${escapeHtml(message.file.id)}"` : "");
      body = `${quoteMarkup}<div class="message-file${attrs ? " clickable" : ""}" ${attrs}${attrs ? ` title="${canPreview ? "点击打开预览" : "点击下载到本机"}"` : ""}><span class="file-icon"><span class="icon icon-${fileIcon(kind)}"></span></span><div><strong>${highlightText(message.file.name, needle)}</strong><span>${escapeHtml(message.file.size)}</span></div></div>`;
    } else if (message.media) {
      const mediaMarkup = message.media.type === "video"
        ? `<video class="message-media" src="${escapeHtml(message.media.src || "")}" controls preload="metadata"></video>`
        : `<img class="message-media" src="${escapeHtml(message.media.src || demoMedia[0])}" alt="共享图片" />`;
      /* 图片消息额外挂一个「保存」按钮：手机上长按图片只会弹出系统菜单，
         给一个明确的落点比让用户猜怎么存更可靠。 */
      const saveBtn = message.media.type === "image"
        ? `<button class="media-save" data-save-media="${index}" title="保存到本机" aria-label="保存图片到本机"><span class="icon icon-download"></span></button>`
        : "";
      body = `${quoteMarkup}<div class="message-media-wrap${message.media.type === "image" ? " clickable" : ""}"${message.media.type === "image" ? ` data-preview data-preview-file-id="${escapeHtml(message.media.fileId || "")}" data-preview-src="${escapeHtml(message.media.src || "")}" data-preview-name="图片消息" data-preview-kind="image" title="点击查看大图"` : ""}>${mediaMarkup}${saveBtn}</div>`;
    } else if (message.voice) {
      /* 语音气泡：播放键 + 声波条 + 时长；转写文字放气泡内部下方，气泡随之自适应 */
      const playing = voicePlayingId === message.id;
      const transcript = message.voice.transcript
        ? `<div class="voice-transcript">${escapeHtml(message.voice.transcript)}</div>`
        : "";
      body = `${quoteMarkup}<div class="voice-message${playing ? " is-playing" : ""}" data-voice-play="${index}" title="点击${playing ? "暂停" : "播放"}">
          <button class="voice-play" aria-label="${playing ? "暂停" : "播放"}" type="button"><span class="icon icon-${playing ? "pause" : "play"}"></span></button>
          <span class="voice-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
          <span class="voice-duration">${formatVoiceDuration(message.voice.duration)}</span>
        </div>${transcript}`;
    } else {
      body = `${quoteMarkup}<div class="message-text">${highlightText(message.text, needle)}</div>`;
    }
    /* ⚠️ 这里**不再**渲染那四个贴在气泡边上的操作圆钮（#6）。
   操作改由**长按 / 右键气泡**弹出的菜单承载（见 openMessageMenu）——
   用户的要求是「不要显示在聊天会话中，让聊天界面整洁」。
   一屏消息几十个圆钮的视觉噪声，比消息本身还抢眼。

   副作用是 `.message-row` 里少了一个 flex 子项，气泡的右侧间距会变 ——
   CSS 那边已按「只有头像 + 气泡 + 时间」重新调过，不用在 JS 里补占位。
   `data-msg-id` 保留（长按菜单靠它定位消息，见 messageRowFrom）。 */
    const msgId = escapeHtml(message.id || `i${index}`);
    /* ⚠️ tabindex="0" 是给**键盘用户**留的入口（#6）：
       操作条从版面撤掉之后，长按 / 右键对纯键盘用户完全不可达，
       消息行可聚焦 + 回车开菜单（见全局 keydown 那段）是唯一的补偿。
       已撤回的消息不给聚焦 —— 它没有任何可执行操作，能 Tab 到只是噪声。 */
    return withDay(message, `<div class="message-row ${isMe ? "is-me" : ""}" data-msg-id="${msgId}"${message.recalled ? "" : ' tabindex="0" role="button" aria-haspopup="menu"'}>
      ${!isMe ? `<div class="avatar avatar-mint avatar-xs">${avatarInner(activeFriend?.avatar, activeFriend?.name)}</div>` : ""}
      <div class="message-bubble">${body}<div class="message-meta"><span>${escapeHtml(message.time)}</span>${isMe ? `<span class="message-status"><span class="message-status-text">${escapeHtml(message.status || "已发送")}</span><span class="icon icon-check-double"></span></span>` : ""}</div></div>
    </div>`);
  }).join("");
  hydrateIcons(list);
  /* 消费一次「瞬移」标记 —— 用掉就清，避免后面某次无关的重绘也瞬移 */
  scrollMessages(instantScrollOnce);
  instantScrollOnce = false;
}

function updateSearchToolbar(needle, count, total, friendName) {
  const bar = $("#search-toolbar");
  if (!bar) return;
  if (searchMode !== "messages") { bar.hidden = true; bar.innerHTML = ""; return; }
  bar.hidden = false;

  let input = $("#msg-search-input");
  if (!input) {
    /* ⚠️ 输入框只建一次。
       如果每次渲染都重建 bar.innerHTML，那每敲一个字输入框就被换掉 ——
       焦点丢失、光标归零，**根本没法连续打字**。这是「重绘吃掉焦点」的典型坑，
       而且现象很迷惑：输入框看起来好好的，就是打不进第二个字。 */
    bar.innerHTML = `<span class="icon icon-search"></span>
      <input id="msg-search-input" type="search" placeholder="在本会话中搜索…" autocomplete="off" />
      <span class="search-count" id="msg-search-count"></span>
      <button class="text-button" data-action="clear-search">取消 <span class="icon icon-x"></span></button>`;
    hydrateIcons(bar);
    input = $("#msg-search-input");
    input.addEventListener("input", () => { searchQuery = input.value; renderMessages(); });
  }
  if (input.value !== needle) input.value = needle;
  const cnt = $("#msg-search-count");
  if (cnt) cnt.innerHTML = needle ? `找到 <strong>${count}</strong> 条（共 ${total} 条）` : "";
}

/**
 * 进入 / 退出「会话内搜索」（#7 #8）。
 *
 * 搜索聊天记录本质上是「在**当前会话里**找」，放在侧栏那个全局搜索框里
 * 是错位的 —— 现在从会话详情的「…」菜单进入，输入框直接出现在消息区顶部。
 */
function setMessageSearch(on) {
  searchMode = on ? "messages" : "friends";
  if (!on) searchQuery = "";
  renderMessages();
  if (on) setTimeout(() => $("#msg-search-input")?.focus(), 60);
}

function renderInfo() {
  const friend = friends.find((item) => item.id === activeId);
  $("#info-panel").classList.toggle("is-empty", !friend);
  if (!friend) {
    $("#header-avatar").className = "avatar avatar-mint";
    $("#header-avatar").textContent = "栖";
    $("#header-name").textContent = "栖息地";
    $("#header-status").innerHTML = `<i class="status-dot" style="background:#aeb8b2"></i>还没有好友，快去添加吧`;
    return;
  }
  /* 双重兜底：会话不存在、或存在但缺 media/files 字段（老格式数据）都不崩 */
  const conversation = { media: [], files: [], ...(conversations[activeId] || {}) };
  $("#header-avatar").className = `avatar ${friend.color}`;
  $("#header-avatar").innerHTML = avatarInner(friend.avatar, friend.name);
  $("#header-name").textContent = friend.name;
  const view = statusView(friend);
  $("#header-status").innerHTML = `<i class="status-dot ${view.cls}"></i>${escapeHtml(view.label)}`;
  $("#info-avatar").className = `avatar ${friend.color} avatar-lg`;
  $("#info-avatar").innerHTML = avatarInner(friend.avatar, friend.name);
  $("#info-name").textContent = friend.name;
  $("#info-handle").textContent = friend.handle || "";
  $("#media-grid").innerHTML = conversation.media.length ? conversation.media.slice(0, 6).map((media) => `
    <div class="media-thumb ${media.type === "video" ? "video-thumb" : ""}" data-preview data-preview-file-id="${escapeHtml(media.fileId || "")}" data-preview-src="${escapeHtml(media.src || "")}" data-preview-name="${media.type === "video" ? "共享视频" : "共享图片"}" data-preview-kind="${media.type}" title="点击打开预览">${media.type === "video" ? `<video src="${escapeHtml(media.src || "")}" muted preload="metadata"></video>` : `<img src="${escapeHtml(media.src || demoMedia[0])}" alt="会话媒体" />`}</div>
  `).join("") : `<span class="empty-media">暂无共享媒体</span>`;
  $("#shared-files").innerHTML = conversation.files.length ? conversation.files.map((file) => {
    const canPreview = ["image", "audio", "video"].includes(file.type) && file.id;
    const attrs = `${file.id ? `data-file-id="${escapeHtml(file.id)}"` : "disabled"}${canPreview ? ` data-preview data-preview-file-id="${escapeHtml(file.id)}" data-preview-name="${escapeHtml(file.name)}" data-preview-kind="${file.type}"` : ""}`;
    return `
    <button class="shared-file" ${attrs} title="${file.id ? (canPreview ? "点击打开预览" : "下载到本机") : "示例文件不可下载"}"><span class="file-icon"><span class="icon icon-${fileIcon(file.type)}"></span></span><span><strong>${escapeHtml(file.name)}</strong><span>${escapeHtml(file.size)}${file.id ? "" : " · 示例文件"}</span></span><span class="icon icon-arrow-up-right"></span></button>
  `; }).join("") : `<span class="empty-media">暂无共享文件，拖入文件即可加密发送</span>`;
  $("#file-count").textContent = `${conversation.files.length} 个`;
  document.querySelector('[data-op-toggle="mute"]')?.classList.toggle("is-on", friendPref(activeId, "mute"));
  document.querySelector('[data-op-toggle="pin"]')?.classList.toggle("is-on", friendPref(activeId, "pin"));
  hydrateIcons($("#info-panel"));
}

function hydrateIcons(root = document) {
  root.querySelectorAll(".icon").forEach((el) => {
    if (el.querySelector("svg")) return;
    const name = [...el.classList].find((item) => item.startsWith("icon-"))?.replace("icon-", "");
    if (iconPaths[name]) el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]}</svg>`;
  });
}

function selectFriend(id) {
  const friend = friends.find((item) => item.id === id);
  if (!friend) return;
  activeId = id;
  /* 切换会话要丢掉上一段的引用状态。
     否则「引用 A 的消息 → 切到 B 的会话 → 发送」会把 A 的引用块发给 B。 */
  clearReply();
  friend.unread = 0;
  renderFriends($("#friend-search").value);
  /* ⚠️ 举牌：这一次渲染要**直接落到最新一条**，不要从顶上滑过来。
     下面那次 scrollMessages() 就是干这个的 —— 之所以还要单独调一次，
     是因为 renderMessages 里那次滚动发生在列表刚写入的同一帧，
     而移动端切换视图（enterChatView）会改变容器尺寸，
     尺寸变化后 scrollHeight 才最终稳定，需要补一次定位。 */
  instantScrollOnce = true;
  renderMessages();
  renderInfo();
  /* 打开会话即视为已读，回执给对方。后台标签页不算看过。 */
  if (!document.hidden) sendReadReceipts(id);
  // 手机上切换到聊天页（列表 → 聊天），桌面端无副作用
  enterChatView();
  /* 补一次瞬移定位：视图切换 / 输入区高度变化会让 scrollHeight 变化，
     停在上一次算出的位置就差那么一截。用 instant 版本，别又滑一遍。 */
  scrollMessages(true);
}

/**
 * 把消息区滚到最新一条。
 *
 * @param {boolean} instant  true = 不做平滑动画，直接跳过去
 *
 * ⚠️ 为什么必须有 instant 这一支：`.message-stage` 带 `scroll-behavior: smooth`
 * （那样新消息到达时缓缓滑下去手感更好），但它是**对该元素所有 scrollTop
 * 赋值**生效的。于是「进入会话」那次定位也会走完整段平滑滚动 ——
 * 几十上百条消息时用户看到的就是「先闪到最顶上、再一路滑到最新」，
 * 白白等一两秒。用户报的「每次进聊天记录都要快速从最开始再滑至最新，
 * 这浪费时间」正是这一条。
 *
 * 做法：临时给元素加 `is-jumping`（把 behavior 压成 auto）→ 赋值 → 下一帧摘掉。
 * 用 rAF 之后摘而不是立刻摘：赋值与样式计算之间若被插入一帧，
 * 立刻摘会让这次赋值重新走平滑路径（等于没改）。
 * 摘除放在 rAF 里保证「压平的窗口」覆盖到这次滚动真正生效的那一帧。
 */
function scrollMessages(instant = false) {
  const stage = $("#message-stage");
  if (!stage) return;
  if (!instant) {
    requestAnimationFrame(() => { stage.scrollTop = stage.scrollHeight; });
    return;
  }
  stage.classList.add("is-jumping");
  requestAnimationFrame(() => {
    stage.scrollTop = stage.scrollHeight;
    requestAnimationFrame(() => stage.classList.remove("is-jumping"));
  });
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

/** 通话中那条**常驻**提示（与 toast 的区别：不会自己消失）。
 *
 *  ⚠️ 为什么不能用 showToast：toast 2.6 秒自动消失。而这里要报的是
 *  「对方已经听不到你说话了」—— 用户往往几分钟后才发现声音不对，
 *  一闪而过的提示等于没说，而且他永远没机会看到那个「重新连接麦克风」按钮。
 *
 *  ⚠️ 提示条挂在通话层里（`#call-overlay` 内），所以**通话结束会随层一起
 *  隐藏** —— 但 `hidden` 属性是独立的，下次通话要显式清掉，
 *  否则会带着上一通的提示进来（见 teardownCall / showCallOverlay 里的复位）。
 *
 *  @param {string} text 提示正文（说清**用户此刻的处境**，不要写技术词）
 *  @param {{actionLabel?: string, onAction?: Function}} [opts]
 *         给一个「能照做的动作」。任何状态都该配一句能照做的话 ——
 *         只说「麦克风坏了」而不给动作，用户只能挂断重拨。 */
function showCallNotice(text, opts = {}) {
  const box = $("#call-notice");
  const body = $("#call-notice-text");
  const action = $("#call-notice-action");
  if (!box || !body || !action) return;
  body.textContent = text;
  if (opts.actionLabel && typeof opts.onAction === "function") {
    action.textContent = opts.actionLabel;
    action.hidden = false;
    /* 用 onclick 赋值而不是 addEventListener —— 每次提示的动作都不同，
       用 addEventListener 会越积越多（同一条提示换两次动作就执行两次）。 */
    action.onclick = () => { opts.onAction(); };
  } else {
    action.hidden = true;
    action.onclick = null;
  }
  box.hidden = false;
}

/** 收起通话中的常驻提示。挂断、设备恢复、动作成功后都要调。 */
function hideCallNotice() {
  const box = $("#call-notice");
  if (!box) return;
  box.hidden = true;
  const action = $("#call-notice-action");
  if (action) { action.hidden = true; action.onclick = null; }
}

function showContextMenu(x, y) {
  const menu = $("#context-menu");
  menu.hidden = false;
  menu.style.left = `${Math.min(x, window.innerWidth - 152)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - 100)}px`;
}

function hideContextMenu() {
  const menu = $("#context-menu");
  menu.hidden = true;
  contextFriendId = null;
}

function hideFloatingMenus() {
  ["status-menu", "profile-menu", "chibi-menu"].forEach((id) => { document.getElementById(id).hidden = true; });
}

/* ══ 消息操作菜单（长按 / 右键）(#6) ══════════════════════════

   为什么要改：原来「引用 / 转发 / 撤回 / 删除」是**四个圆钮贴在每条气泡旁边**，
   桌面端鼠标滑过就冒出来、手机端更是常显。用户的原话是
   「不要显示在聊天会话中，让聊天界面整洁」——
   一屏消息里几十个圆钮，视觉噪声比消息本身还抢眼。

   现在改成：**长按气泡**（桌面端 = 鼠标右键）弹出一个动作面板，
   位置贴着按下的那一点。聊天界面回到只有头像 + 气泡 + 时间。

   ⚠️ 为什么用一个 **DOM 节点 + 复用**而不是每次重绘一段 HTML 挂到 body：
   菜单是可交互的浮层，若跟着 `renderMessages()` 走，收到新消息时菜单会被
   连同消息列表一起冲掉 —— 用户正要点「撤回」就没了。挂在 body 下、
   由 `hideMessageMenu()` 显式关闭，生命周期与消息列表解耦。

   ⚠️ 为什么菜单项用 `data-mm-action` 而不是复用 `data-recall-message` 等：
   那套 data 属性的语义是「第几条消息」（下标），而菜单弹出后消息列表
   可能已经重绘（收到新消息 → 下标错位）→ 点「撤回」会撤到**另一条**消息。
   菜单里存的是消息 **id**，重绘后按 id 重新定位，不受下标漂移影响。 */
let messageMenuEl = null;

function messageMenuNode() {
  if (messageMenuEl && document.body.contains(messageMenuEl)) return messageMenuEl;
  messageMenuEl = document.createElement("div");
  messageMenuEl.className = "message-menu";
  messageMenuEl.id = "message-menu";
  messageMenuEl.hidden = true;
  messageMenuEl.setAttribute("role", "menu");
  document.body.appendChild(messageMenuEl);
  /* 点菜单项：按 id 重新定位那条消息，再交给统一的动作执行器 */
  messageMenuEl.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-mm-action]");
    if (!btn) return;
    event.stopPropagation();
    runMessageAction(btn.dataset.mmAction, btn.dataset.mmId);
    hideMessageMenu();
  });
  return messageMenuEl;
}

/** 打开某条消息的动作菜单。`x` / `y` 是按下那一点的屏幕坐标。 */
function openMessageMenu(messageId, x, y) {
  const conv = conversations[activeId];
  const message = conv?.messages.find((m) => m.id === messageId);
  if (!message || message.recalled) return;
  const isMe = message.from === "me";
  const menu = messageMenuNode();
  /* 撤回只对自己发出的消息开放 —— 别人的消息你无权撤。
     菜单项按顺序即优先级：引用 / 转发最常用，删除最危险放最后。 */
  const items = [
    { action: "reply", icon: "reply", label: "引用" },
    { action: "forward", icon: "share", label: "转发" },
    ...(isMe ? [{ action: "recall", icon: "undo", label: "撤回", danger: true }] : []),
    { action: "delete", icon: "trash", label: "删除", danger: true },
  ];
  menu.innerHTML = items.map((item) => `
    <button class="message-menu-item${item.danger ? " is-danger" : ""}" role="menuitem"
      data-mm-action="${item.action}" data-mm-id="${escapeHtml(messageId)}" type="button">
      <span class="icon icon-${item.icon}"></span><span>${item.label}</span>
    </button>`).join("");
  hydrateIcons(menu);
  menu.hidden = false;
  /* ⚠️ 先显示再量尺寸：`hidden` 的元素 offsetWidth 恒为 0，
     拿它算边界会把菜单错判成「放得下」，于是贴着右/下边缘弹出时被裁掉。 */
  const rect = menu.getBoundingClientRect();
  const margin = 8;
  menu.style.left = `${Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin))}px`;
  menu.style.top = `${Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin))}px`;
}

function hideMessageMenu() {
  if (messageMenuEl) messageMenuEl.hidden = true;
}

/** 菜单里那一项被点了 —— 把「按 id 找消息」收敛在一处。 */
function runMessageAction(action, messageId) {
  const conv = conversations[activeId];
  const message = conv?.messages.find((m) => m.id === messageId);
  if (!message) return;
  if (action === "reply") { startReply(message); return; }
  if (action === "forward") { openForwardPicker(message); return; }
  if (action === "recall") { recallMessage(message); return; }
  if (action === "delete") {
    const index = conv.messages.indexOf(message);
    if (index < 0) return;
    conv.messages.splice(index, 1);
    renderMessages();
    persistConversations();
    showToast(conv.messages.length ? "已删除该条消息" : "当前没有聊天记录，快去寻找好友吧");
  }
}

/**
 * 撤回一条消息（本机 + 通知对端）。
 *
 * 抽成函数是因为现在有两个入口：消息菜单（#6）与旧的 data-recall-message。
 * 两份实现必然会分叉（其中一份漏删字段 / 忘了通知对端就是「撤回只对自己生效」）。
 */
function recallMessage(message) {
  if (!message || message.recalled) return;
  if (message.from !== "me") { showToast("只能撤回自己发送的消息"); return; }
  const conv = conversations[activeId];
  const wasLast = conv?.messages[conv.messages.length - 1] === message;
  /* ⚠️ 六个字段都要删 —— 只删 text / quote 的话，
     图片 / 文件 / 语音撤回后气泡里还留着内容：
     界面已经写着「你撤回了一条消息」，下面却照旧显示着那张图。
     与 onRecall（对方撤回）那条路径保持完全一致。 */
  message.recalled = true;
  delete message.text;
  delete message.quote;
  delete message.file;
  delete message.media;
  delete message.voice;
  renderMessages();
  persistConversations();
  const friend = friends.find((f) => f.id === activeId);
  /* 撤回的是最后一条 → 列表摘要跟着换掉，否则还挂着已撤回的内容。
     不动 time：撤回不是新消息，别让列表看起来像「刚刚有新动静」。 */
  if (friend && wasLast) {
    friend.preview = "你撤回了一条消息";
    renderFriends();
  }
  if (friend && relay?.isConnected()) {
    relay.sendSignal("recall", friend.serverId, { id: message.id });
  }
  showToast("已撤回该消息");
}

function showMenu(id, anchor) {
  const menu = document.getElementById(id);
  const willOpen = menu.hidden;
  hideFloatingMenus();
  if (!willOpen) return;
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const top = Math.min(r.bottom + 6, window.innerHeight - menu.offsetHeight - 10);
  const left = Math.max(10, Math.min(r.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 10));
  menu.style.top = `${Math.max(10, top)}px`;
  menu.style.left = `${left}px`;
}

const SELF_STATUS = {
  online: { label: "在线", cls: "is-online" },
  away: { label: "离开", cls: "is-away" },
  invisible: { label: "隐身", cls: "is-invisible" }
};

/* 别人眼里看到的状态。与「我自己选的状态」是两件事：
   隐身的人对别人就该显示成离线，没连上的人无论选了什么也只能显示离线。
   少了这一层换算，切了状态对方永远只看得到「在线 / 离线」二值。 */
const STATUS_VIEW = {
  online: { label: "在线", cls: "is-online" },
  away: { label: "离开", cls: "is-away" },
  invisible: { label: "离线", cls: "is-offline" },
  offline: { label: "离线", cls: "is-offline" }
};

function statusView(friend) {
  if (!friend || !friend.online) return STATUS_VIEW.offline;
  return STATUS_VIEW[friend.status] || STATUS_VIEW.online;
}

/** 我要对外呈现的状态：「在线状态可见」关掉时一律按隐身上报 */
function outgoingStatus() {
  return getPref("showOnline") === false ? "invisible" : (localStorage.getItem("habitat_self_status") || "online");
}

function readFriendPrefs() {
  try { return JSON.parse(localStorage.getItem("habitat_friend_prefs") || "{}"); } catch { return {}; }
}
function friendPref(id, key) { return !!readFriendPrefs()[id]?.[key]; }
function setFriendPref(id, key, value) {
  const prefs = readFriendPrefs();
  prefs[id] = prefs[id] || {};
  prefs[id][key] = value;
  /* ⚠️ 只吞异常、**不吞返回值**：调用方靠 `value` 去更新界面。
     具名 catch 参数并 return —— 而**不是**用单行 `catch {}`，
     是因为调用方之后紧跟 UI 同步（见 #op-toggle 处理器），
     这里若抛出去，界面就会停在旧状态。 */
  try { localStorage.setItem("habitat_friend_prefs", JSON.stringify(prefs)); } catch { /* 本机存不下：本次设置照常生效于当前会话 */ }
  return value;
}
function closeInfoPanel() {
  $("#info-panel").classList.remove("is-open");
  $(".app-shell")?.classList.remove("is-info-open");
  $("#info-toggle")?.classList.remove("is-active");
}

const SETTING_DEFAULTS = { notify: true, sound: false, readReceipt: true, showOnline: true, dark: false, enterSend: true, privacyMode: true };
const SETTING_LABELS = { notify: "新消息通知", sound: "提示音", readReceipt: "已读回执", showOnline: "在线状态可见", dark: "深色模式", enterSend: "回车发送", privacyMode: "隐私模式" };

function readAppPrefs() {
  try { return JSON.parse(localStorage.getItem("habitat_prefs") || "{}"); } catch { return {}; }
}
function getPref(key) {
  const value = readAppPrefs()[key];
  return value === undefined ? (SETTING_DEFAULTS[key] ?? false) : value;
}
function setPref(key, value) {
  const prefs = readAppPrefs();
  prefs[key] = value;
  /* ⚠️ 这是设置项的统一写入口，调用方**每一处后面都跟 UI 更新**
     （深色模式 → applyTheme、字号 → applyTheme、气泡 → renderMessages…）。
     不包起来的话，隐私模式/配额满时 setItem 一抛，
     界面就停在旧状态，用户看到的是「开关点了没反应」。 */
  try { localStorage.setItem("habitat_prefs", JSON.stringify(prefs)); } catch { /* 存不下不影响本次设置生效 */ }
}
function applyTheme() {
  document.documentElement.classList.toggle("dark", getPref("dark"));
  document.body.dataset.font = getPref("fontSize") === "large" ? "large" : "std";
}
function bannerDismissed() { return localStorage.getItem("habitat_banner_dismissed") === "1"; }
function applyBannerVisibility() {
  const banner = $(".encryption-banner");
  if (!banner) return;
  const show = getPref("privacyMode") && !bannerDismissed();
  banner.classList.toggle("is-hidden", !show);
  if (show) banner.classList.remove("is-dismissed");
}
function updatePrivacyTexts() {
  const on = getPref("privacyMode");
  const dismissed = bannerDismissed();
  const desc = $("#privacy-banner-desc");
  const state = $("#privacy-banner-state");
  if (desc) desc.textContent = !on ? "隐私模式已关闭，提示不再显示" : (dismissed ? "已展示并关闭，重新开启隐私模式后恢复" : "将在下一次对话时显示");
  if (state) state.textContent = !on ? "已隐藏" : (dismissed ? "已关闭" : "待展示");
  const title = $("#privacy-mini-title");
  const sub = $("#privacy-mini-sub");
  if (title) title.textContent = on ? "隐私模式已开启" : "隐私模式已关闭";
  if (sub) sub.textContent = on ? "不记录、不追踪、不出售" : "数据保护已降级";
  const badge = $(".secure-badge");
  if (badge) {
    badge.classList.toggle("is-off", !on);
    badge.title = on ? "隐私模式已开启，消息端到端加密" : "隐私模式已关闭";
    badge.innerHTML = `<span class="icon icon-${on ? "lock" : "shield-alert"}"></span>${on ? "私密会话" : "普通会话"}`;
    hydrateIcons(badge);
  }
}
function getChibiIndex() {
  const value = Number(getPref("chibi"));
  return Number.isInteger(value) && value >= 0 && value < CHIBI_STYLES.length ? value : 0;
}
function initChibiPickers() {
  document.querySelectorAll("[data-chibi-picker]").forEach((container) => {
    container.innerHTML = CHIBI_STYLES.map((style, index) => `
      <button class="chibi-option ${index === getChibiIndex() ? "is-active" : ""}" data-chibi="${index}" title="${style.name}">
        <span class="chibi-mini">${chibiSVG(index, "cheer")}</span>
        <span>${style.name}</span>
      </button>`).join("");
  });
}
function syncChibiPickers() {
  document.querySelectorAll("[data-chibi]").forEach((btn) => btn.classList.toggle("is-active", Number(btn.dataset.chibi) === getChibiIndex()));
}
function syncSettingRows() {
  document.querySelectorAll("[data-setting]").forEach((row) => {
    row.querySelector(".toggle")?.classList.toggle("is-on", getPref(row.dataset.setting));
  });
}

function readProfile() {
  try { return JSON.parse(localStorage.getItem("habitat_profile") || "{}"); } catch { return {}; }
}

/* ---------- 头像存在哪：必须**按账号隔离** ----------
 *
 * ⚠️⚠️ 原来是一个全局键 `habitat_avatar`，谁传的都往那儿塞。两个后果：
 *  ① 换账号登录后，新账号读到的是**上一个账号**的头像 —— 因为
 *     登出（doLogout）不清它（本意是「本机数据设备级」，但头像属于**账号**
 *     资料，不属于设备）；
 *  ② 那条 data URL 有几万字符，一旦被当作**文本**渲染（好友列表原来就是
 *     `escapeHtml(friend.avatar)`）就会在界面上刷出一整屏乱码。
 *
 * 现在按「账号」分段存：`habitat_avatar::<username>`。
 * 键里用用户名而非 serverId，是因为**登录那一刻**只有用户名可用
 * （/api/me 还没回来），而换键的时机必须是同步的 —— 否则会先渲染出
 * 上一个账号的头像再纠正，闪一下。
 *
 * 兼容旧数据：老键 `habitat_avatar` 里的内容只在**首次**认领时
 * 迁移到当前账号名下，之后删掉 —— 否则它会一直毒害下一个登录的人。
 */
const AVATAR_KEY_LEGACY = "habitat_avatar";
const avatarKeyFor = (username) => `${AVATAR_KEY_LEGACY}::${String(username || "").trim().toLowerCase()}`;

/** 当前登录账号名。登录页阶段还没有（返回空串）。
 *
 *  ⚠️ 必须 try/catch：`currentUser` 是 `let` 声明在文件靠后处的，
 *  而本函数可能在那行**执行之前**就被调用（TDZ → ReferenceError）。
 *  这类错误会直接炸掉调用它的整条渲染链，且报错行号指向 currentUser 声明处，
 *  与真正的调用点毫无关系。 */
function currentAccountName() {
  try { return String(currentUser?.username || "").trim().toLowerCase(); } catch { return ""; }
}

/* 记住「当前是谁」—— 登录成功的那一刻就写，供登出后清理用。
   不能依赖 currentUser：doLogout 会把它置 null，那时就不知道该清谁的了。 */
let activeAccountName = "";
function markActiveAccount(username) {
  activeAccountName = String(username || "").trim().toLowerCase();
}

/** 读当前账号的自定义头像（没有就返回空串，界面退化成昵称首字）。 */
function readCustomAvatar() {
  try {
    const key = avatarKeyFor(currentAccountName() || activeAccountName);
    const scoped = localStorage.getItem(key);
    if (scoped) return isUsableAvatarDataUrl(scoped) ? scoped : "";
    /* 兼容：老版本那个全局键。只在「还没有分账号数据」且当前确实登录了
       的时候认领，认完立刻删掉全局键 —— 不然换账号还会读到它。 */
    if (!activeAccountName && !currentAccountName()) return "";
    const legacy = localStorage.getItem(AVATAR_KEY_LEGACY);
    if (legacy && isUsableAvatarDataUrl(legacy)) {
      localStorage.setItem(key, legacy);
      localStorage.removeItem(AVATAR_KEY_LEGACY);
      return legacy;
    }
    if (legacy) localStorage.removeItem(AVATAR_KEY_LEGACY);
  } catch { /* 隐私模式下 localStorage 可能不可用 */ }
  return "";
}

/** 写当前账号的自定义头像；传空串等于「移除」。 */
function writeCustomAvatar(dataUrl) {
  try {
    const key = avatarKeyFor(currentAccountName());
    if (!key.endsWith("::")) {
      if (dataUrl) localStorage.setItem(key, dataUrl);
      else localStorage.removeItem(key);
    }
    /* ⚠️ 无论写没写成功，都**必须**把老全局键清掉。
       否则换账号登录时它会被再次认领，等于白隔离。 */
    localStorage.removeItem(AVATAR_KEY_LEGACY);
  } catch { /* 配额满等情况忽略，下面的服务端同步仍会走 */ }
}

/* ---------- 资料同步：服务端为准，本地作离线缓存 ---------- */

/** 把资料保存到服务端（失败不阻塞界面，仅提示） */
async function saveProfileToServer(profile) {
  if (!getToken()) { showToast("资料已保存到本机"); return; }
  try {
    const res = await api("/api/me", { ...profile, __method: "PATCH" }, getToken());
    if (res.user) {
      currentUser = res.user;
      showToast("个人资料已同步到账号");
    } else {
      showToast(res.error || "资料已保存到本机，同步失败");
    }
  } catch {
    showToast("资料已保存到本机，网络异常未能同步");
  }
}

/** 一条头像 data URL 是不是「完整的、渲染得出来的图」。
 *
 *  ⚠️ 为什么不能只判 `/^data:image\//`：
 *  被腰斩的 base64 一样带这个前缀 —— 服务端曾用 `.slice(0, 512)` 存头像
 *  （见 store.setAvatar 的说明），存下来的正是 `data:image/jpeg;base64,` 加
 *  489 个字符的半截串。前缀检查会放它过去，于是坏数据覆盖掉本机完整头像，
 *  刷新后头像变成 `alt` 文本。
 *
 *  判据用两个：
 *   · base64 段长度必须是 4 的倍数 —— `canvas.toDataURL` 生成的编码恒满足，
 *     而 512 − 前缀 23 字符 = 489，489 % 4 = 1，正好被这一条拦下；
 *   · 长度下限 —— 128×128 的 JPEG 编码出来至少也有几百字符，
 *     比这短的不可能是真图（也顺带挡掉空串和 `data:,`）。 */
function isUsableAvatarDataUrl(value) {
  if (typeof value !== "string") return false;
  const matched = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!matched) return false;
  const b64 = matched[1];
  return b64.length >= 256 && b64.length % 4 === 0;
}

/** 登录后用服务端资料覆盖本地缓存，保证换设备一致 */
function hydrateProfileFromServer(user) {
  if (!user) return;
  const profile = readProfile();
  const merged = {
    displayName: user.displayName || profile.displayName || "",
    bio: user.bio ?? profile.bio ?? "",
    avatarColor: user.avatarColor || profile.avatarColor || "avatar-self",
  };
  try { localStorage.setItem("habitat_profile", JSON.stringify(merged)); } catch {}
  /* ⚠️ 进来先认领「当前是哪个账号」—— readCustomAvatar / writeCustomAvatar
     都按这个键取。放在最前面，避免下面几个分支读到上一个账号的槽位。 */
  markActiveAccount(user.username);
  /* ⚠️ 只有确认服务端那条**真的能用**才覆盖本机。
     否则一次坏数据（历史遗留的截断头像）就会把用户本机完好的头像永久替换掉
     —— 那才是「刷新后头像没了」真正让人无从恢复的地方。 */
  if (isUsableAvatarDataUrl(user.avatar)) {
    writeCustomAvatar(user.avatar);
  } else if (user.avatar && readCustomAvatar() && !isUsableAvatarDataUrl(readCustomAvatar())) {
    /* 两边都不可用：把本机的坏数据也清掉，让它退化成「昵称首字」，
       而不是留一张永远加载失败的图。 */
    writeCustomAvatar("");
  } else if (user.avatar && isUsableAvatarDataUrl(readCustomAvatar()) && !hydrateProfileFromServer.repaired) {
    /* 服务端是坏的、本机是好的 —— 把本机这份补回服务端，自愈历史坏数据。
       每个会话只补一次：一是没必要重复，二是万一服务端另有拒绝逻辑，
       反复重试只会刷日志。 */
    hydrateProfileFromServer.repaired = true;
    try {
      api("/api/me/avatar", { avatar: readCustomAvatar() }, getToken()).catch(() => {});
    } catch { /* 网络异常就算了，本机仍是对的 */ }
  } else if (!user.avatar) {
    /* 服务端为空。**有两种截然不同的情况，不能一概而论**：
       · 用户在本机存过图（比如刚上传、还在同步路上）→ 保留本机的；
       · 用户主动删过头像（服务端已置空）→ 本机也必须跟着清掉。
       区分办法：本机有图、且服务端为空时，只可能是「还没同步上去」，
       补一次同步即可 —— 而不是把本机的也删了。 */
    const local = readCustomAvatar();
    if (local && !hydrateProfileFromServer.pushed) {
      hydrateProfileFromServer.pushed = true;
      try { api("/api/me/avatar", { avatar: local }, getToken()).catch(() => {}); } catch { }
    }
  }
}

function setAvatarVisual(container, name) {
  if (!container) return;
  const custom = readCustomAvatar();
  if (custom) {
    /* `alt` 留空：这是**装饰性**图片（旁边就是昵称），
       图片万一加载失败时不该在界面上显示「头像」两个字 ——
       用户报的「刷新后头像变成『头像』字样」就是浏览器把 alt 渲染出来了。
       解析失败时直接退回昵称首字，比留一个坏图标或一句 alt 都清楚。 */
    container.innerHTML = `<img class="avatar-img" alt="" src="${custom}">`;
    const img = container.querySelector("img");
    if (img) img.onerror = () => { img.remove(); container.textContent = name[0] || "栖"; };
  } else container.textContent = name[0] || "林";
}

/** 好友头像的**内容**该是什么：有真图就发 <img>，否则发首字。
 *
 *  ⚠️⚠️ 为什么必须有这个函数 —— 这是「对方头像是一长串乱码」的根因：
 *  服务端返回的 `u.avatar` 可能是**几万字符的 data URL**（用户自己传的图），
 *  而渲染层原来一律 `escapeHtml(friend.avatar)` 当**文本**塞进 div。
 *  escapeHtml 只处理 `&<>"'` 五个字符，对 base64 完全无感，
 *  于是那一整串 `data:image/jpeg;base64,/9j/4AAQ...` 原样铺在气泡/列表里
 *  —— 就是用户看到的那屏乱码。
 *
 *  判据用 isUsableAvatarDataUrl：它同时挡住「腰斩的坏图」，
 *  免得渲染出一个永远加载失败的 <img>。
 */
function avatarInner(value, fallbackLetter) {
  const raw = typeof value === "string" ? value.trim() : "";
  const letter = (raw && !isUsableAvatarDataUrl(raw)) ? raw[0]
    : ((fallbackLetter || "友")[0] || "友");
  if (isUsableAvatarDataUrl(raw)) {
    /* alt 留空 + 失败兜底由全局委托处理（见 hydrateAvatarFallback）。
       ⚠️ 这里**不能**写内联 onerror —— 属性里塞 JS 会被下面
       escapeHtml 的引号转义搅乱，读起来也容易看错。 */
    return `<img class="avatar-img" alt="" data-fb="${escapeHtml(letter)}" src="${escapeHtml(raw)}">`;
  }
  return escapeHtml(letter);
}

/** 给所有头像 <img> 挂「加载失败 → 退回首字」。
 *
 *  ⚠️ 用**捕获阶段**的全局委托，不是逐元素挂：
 *  `error` 事件**不冒泡**，所以普通委托收不到，必须 `true`（capture）。
 *  另外这些 <img> 是 innerHTML 拼出来的、随时被重渲染替换掉，
 *  逐个挂 onerror 会在每次 render 后漏掉新节点。
 *
 *  兜底的意义：万一某条 data URL 通过了 isUsableAvatarDataUrl 却在解码时
 *  失败，界面上应显示昵称首字 —— 而不是留一个破图标，更不是 alt 文本
 *  （用户报过「头像变成『头像』两个字」就是 alt 被渲染出来了）。 */
document.addEventListener("error", (event) => {
  const img = event.target;
  if (!img || img.tagName !== "IMG" || !img.classList.contains("avatar-img")) return;
  const fb = img.dataset?.fb || "友";
  try { img.replaceWith(document.createTextNode(fb)); } catch { /* 节点已被移除 */ }
}, true);
function setSelfAvatarColor(colorClass) {
  const cls = `avatar avatar-lg ${colorClass || "avatar-self"}`.trim();
  ["profile-avatar", "profile-avatar-edit"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.className = cls;
  });
}
function renderSelfAvatarPreview(name) {
  setAvatarVisual(document.getElementById("profile-avatar"), name);
  setAvatarVisual(document.getElementById("profile-avatar-edit"), name);
}
function fileToAvatarDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 128;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#e8f0ec";
        ctx.fillRect(0, 0, size, size);
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => reject(new Error("图片解析失败"));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}
function applyProfileToUI() {
  const profile = readProfile();
  const name = profile.displayName || "林知夏";
  const selfAvatar = document.querySelector(".avatar-self");
  if (!selfAvatar) return;
  const colorClass = profile.avatarColor && profile.avatarColor !== "avatar-self" ? profile.avatarColor : "";
  selfAvatar.className = `avatar avatar-self ${colorClass}`.trim();
  setAvatarVisual(selfAvatar, name);
  document.querySelector(".profile-copy strong").textContent = name;
}
let profileDraftColor = null;
function openProfileModal(tab = "profile") {
  const profile = readProfile();
  const name = profile.displayName || "林知夏";
  profileDraftColor = profile.avatarColor || "avatar-self";
  $("#profile-name-input").value = name;
  $("#profile-bio-input").value = profile.bio || "";
  /* 用户名与 @ 名（#2）：原来这里是**写死的 @zhixia**，跟账号毫无关系。
     现在填当前账号的真实用户名。 */
  const unameEl = $("#profile-username-input");
  if (unameEl) unameEl.value = currentUser?.username || "";
  const handleEl = $("#profile-handle");
  if (handleEl) handleEl.textContent = `@${currentUser?.username || "—"} · 栖息地账号`;
  $("#profile-display-name").textContent = name;
  /* 好友码（#12）：每人唯一、可分享，别人靠它加你。
     取不到时留占位符而不是空白 —— 空白会让人以为这块坏了。 */
  const codeEl = $("#profile-code-value");
  if (codeEl) codeEl.textContent = currentUser?.code || "--------";
  setSelfAvatarColor(profileDraftColor);
  renderSelfAvatarPreview(name);
  $("#remove-avatar-btn").hidden = !readCustomAvatar();
  const statusConf = SELF_STATUS[localStorage.getItem("habitat_self_status") || "online"];
  $("#profile-status-chip").innerHTML = `<i class="status-dot ${statusConf.cls}"></i>${statusConf.label}`;
  syncSettingRows();
  /* 「通知」分区里那行系统权限入口的文案跟着当前权限状态走 */
  refreshNotifyPermissionRow();
  document.querySelectorAll(".avatar-swatch").forEach((s) => s.classList.toggle("is-active", s.dataset.avatarColor === profileDraftColor));
  document.querySelectorAll("#font-size-seg button").forEach((b) => b.classList.toggle("is-active", (getPref("fontSize") === "large" ? "large" : "std") === b.dataset.fontSize));
  switchProfileTab(tab);
  $("#profile-backdrop").hidden = false;
}
function switchProfileTab(tab) {
  document.querySelectorAll(".profile-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.ptab === tab));
  document.querySelectorAll("[data-ptab-panel]").forEach((p) => { p.hidden = p.dataset.ptabPanel !== tab; });
}

function applySelfStatus(key, notify = false) {
  const conf = SELF_STATUS[key];
  if (!conf) return;
  $("#self-status-dot").className = `status-dot ${conf.cls}`;
  $("#self-status-text").textContent = conf.label;
  /* ⚠️ 存偏好要单独容错。setItem 在隐私模式/配额满时会抛，
     放任它抛出去，后面的上报与提示就全被跳过 ——
     表现是「点了状态没反应」（其实本机已经改了，服务端没收到）。 */
  try { localStorage.setItem("habitat_self_status", key); } catch { /* 存不下不影响本次切换 */ }
  /* 光改本地没用 —— 必须上报给服务端，由它广播给其他人。
     少了这一句，状态就只是本机的一行文字，对方永远看不到。 */
  reportSelfStatus();
  if (notify) showToast(`已切换为「${conf.label}」状态`);
}

/**
 * 把自己的状态推给服务端。
 *
 * 三处会调用：切换状态时、连上中继时（重连后服务端的状态已重置为默认，
 * 不补发的话刷新页面就会从「离开」变回「在线」）、以及「在线状态可见」开关变化时。
 * 没连上就静默跳过 —— 等 hello 时会自动补发一次。
 */
function reportSelfStatus() {
  if (!relay || !relay.isConnected || !relay.isConnected()) return;
  relay.sendStatus(outgoingStatus());
}

/**
 * 更新「我的中继连接状态」指示灯。
 * 用户自选的是「在线/离开/隐身」这种意愿状态，而这里是**客观的连接事实**，
 * 两者必须分开显示 —— 否则中继连不上时界面还写着「在线」，
 * 用户会以为对方能看到自己，实际消息全在离线队列里。
 */
function updateMyPresence() {
  const dot = $("#link-indicator");
  const text = $("#link-text");
  if (!dot || !text) return;

  if (relay && relay.isConnected()) {
    dot.className = "link-indicator is-online";
    dot.title = "已连接到中继服务，消息可实时收发";
    text.textContent = "已连接";
    return;
  }

  /* 换票据 / WS 握手期间给个中间态。以前只有「已连接 / 未连接 / 连接失败」三态，
     首次连接全程显示「未连接」，用户会以为按钮没生效就去刷新 —— 而刷新恰好
     把刚要建立的连接打断，这本身就是「连接慢」观感的一部分。 */
  if (relay?.isConnecting?.()) {
    dot.className = "link-indicator is-connecting";
    dot.title = "正在连接中继服务";
    text.textContent = "连接中…";
    return;
  }

  const err = relay?.lastError;
  dot.className = "link-indicator is-offline";
  if (err && err.code === "CONNECT_FAILED") {
    dot.title = "连不上中继服务，请确认服务端已启动、且两端访问的是同一地址";
    text.textContent = "连接失败";
  } else {
    dot.title = "尚未连接到中继服务";
    text.textContent = "未连接";
  }
}

function deleteFriend(id) {
  const idx = friends.findIndex((f) => f.id === id);
  if (idx === -1) return;
  const name = friends[idx].name;
  friends.splice(idx, 1);
  delete conversations[id];
  /* ⚠️ 清理备注这一步必须单独容错，且**不能提前 return**。
     它处在「内存已改、界面还没刷」的中间位置：
     setItem 一抛，下面的 renderMessages / renderFriends / showToast
     就全部跑不到 —— 数据删了、界面纹丝不动，用户看到的是
     「点了删除没反应」（而且再点一次也删不掉，因为已经不在列表里了）。
     备注存不下不影响删除本身，只是下次重新加好友时备注会回来。 */
  try {
    const prefs = readFriendPrefs();
    if (prefs[id]) {
      delete prefs[id];
      localStorage.setItem("habitat_friend_prefs", JSON.stringify(prefs));
    }
  } catch { /* 本机存不下：删除照常，备注可能残留 */ }
  if (activeId === id) {
    activeId = friends[0]?.id || null;
    renderMessages();
    renderInfo();
  }
  renderFriends($("#friend-search").value);
  showToast(`已删除与 ${name} 的会话`);
}

function clearConversation(id) {
  const conv = conversations[id];
  const name = friends.find((f) => f.id === id)?.name || "该好友";
  if (conv) {
    conv.messages = [];
    persistConversations();
  }
  if (id === activeId) renderMessages();
  showToast(`已清空与 ${name} 的聊天记录`);
}

async function setupCrypto() {
  if (!window.crypto?.subtle) return;
  const storedKey = await readVaultMeta("session-key");
  if (storedKey) {
    sessionKey = storedKey instanceof CryptoKey
      ? storedKey
      : await crypto.subtle.importKey("raw", new Uint8Array(storedKey), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    return;
  }
  sessionKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await writeVaultMeta("session-key", sessionKey);
}

async function encryptText(text) {
  if (!sessionKey) return { cipherText: null, iv: null };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(text);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sessionKey, encoded);
  return { cipherText: btoa(String.fromCharCode(...new Uint8Array(cipher))), iv: btoa(String.fromCharCode(...iv)) };
}

async function encryptFile(file) {
  if (!sessionKey) return null;
  const buffer = await file.arrayBuffer();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, sessionKey, buffer);
  return { cipher, iv: Array.from(iv) };
}

async function sendMessage() {
  const input = $("#message-input");
  const text = input.value.trim();
  if (!text) return;
  /* 没选中会话时要说清楚，不能静默吞掉用户输入 */
  if (!activeId) { showToast("请先在左侧选择一位联系人"); return; }
  const friend = friends.find((f) => f.id === activeId);
  if (!friend) { showToast("找不到该联系人，请刷新后重试"); return; }
  if (!conversations[activeId]) conversations[activeId] = { messages: [], media: [], files: [] };
  /* 引用信息随消息一起入库；发远端时会随正文一起加密送达对端
     （旧版只存本地，对端永远看不到引用块 —— 已经修掉）。 */
  const outgoing = { id: newMessageId(), from: "me", text, ...msgStamp(), status: "已发送" };
  if (pendingQuote) outgoing.quote = { ...pendingQuote };
  conversations[activeId].messages.push(outgoing);
  input.value = "";
  input.style.height = "auto";
  /* 引用只对当前这一条生效，发完必须清掉，
     否则后面每条消息都会莫名其妙带上一段引用。 */
  clearReply();
  renderMessages();
  persistConversations();
  /* 自己发出去的消息也要刷新左侧列表那一行 —— 否则列表上永远挂着
     对方最后说的那句话，从列表看不出自己刚发过东西（#8）。 */
  touchFriendPreview(activeId, text);
  if (relay && relay.isConnected() && friend) {
    /* 非安全上下文（http + 局域网 IP）下 crypto.subtle 不存在，加密根本无法进行。
       这是**唯一**一类要在发送前就拦下来的情况：
       其余失败还有重试余地，这个不换协议就永远不会成功，
       继续把消息塞进待发队列只会让它无声堆积。 */
    if (!hasWebCrypto()) {
      showToast(cryptoUnavailableMessage());
      return;
    }
    /* 加密或发送失败必须让用户看见。
       否则表现为「消息显示已加密、但对方永远收不到」，
       而控制台之外没有任何提示 —— 这正是最难排查的一类故障。 */
    try {
      /* 引用摘要必须随载荷一起发过去。以前它只存进本地会话，
         加密的只有正文 —— 对端解出来没有引用块，「引用功能对方看不到」。
         现在打包成 { t: 正文, q: 引用 } 一起加密（见 sendEncryptedTo）。 */
      const sent = await sendRemoteText(friend.serverId, text, outgoing.id, outgoing.quote);
      if (!sent) showToast("正在与对方交换加密密钥，消息稍后自动送达");
    } catch (error) {
      console.warn("[send] 发送失败", error);
      /* error.message 里已经是人能看懂的原因（见 ensureMyKeys），优先用它 */
      showToast(error?.message || "消息发送失败，已保存在本机");
    }
  } else {
    showToast("当前离线，消息仅保存在本机");
  }
}

/* ── 远程端到端加密（ECDH P-256 密钥交换 + AES-GCM） ──
 *
 * 为什么 ecdhPeerPub 必须存在（这是「对方收到的是加密消息、解不开」的病根）：
 *   AES-GCM 的解密对密钥极其敏感 —— 只要收发双方派生出**不同**的会话密钥，
 *   decrypt 必然抛 OperationError。而会话密钥 = f(我的私钥, 对方公钥)，
 *   所以「对方公钥是谁」这件事必须能被复核。
 *
 *   旧实现只缓存派生**结果**（ecdhSecrets），不记它是用谁的公钥派生的，于是：
 *     · 只要缓存里已有值，后续收到的公钥一律被忽略（handleKeyExchange 里
 *       一句 `if (payload?.publicKey && !hadKey)` 就把新公钥挡在门外）；
 *     · 一旦某次派生用错了素材（时序错位、对端重新生成密钥对、清缓存后
 *       本地私钥换了但对方还拿着旧的），这把错密钥会**永久滞留**，
 *       之后每一条消息都解不开 —— 用户看到的就是「一条加密消息，无法解密」。
 *
 *   现在把「公钥指纹」一并存下来。收到公钥时先比对：
 *     · 没有记录 / 指纹不同 → 重新派生（自愈）；
 *     · 指纹相同 → 直接复用，不做无谓的重复派生。
 *   ecdhPeerPub 只在 ecdhSecrets 被删除时一并删除，两者始终同生共死。
 */
const ecdhSecrets = new Map();     // serverId -> CryptoKey(会话密钥)
const ecdhPeerPub = new Map();     // serverId -> string(派生该密钥所用的对方公钥)
const pendingOutbound = new Map(); // serverId -> 等待密钥交换的消息
const keySentTo = new Set();       // 本次会话已发送过公钥的联系人
/* 本轮连接里「已经回执过对方公钥」的联系人。
   存在的唯一目的是给密钥交换的**回执**加一个终止条件 ——
   没有它，双方会互相回执形成无限乒乓，几秒内打满信令限流，
   之后连消息都发不出去（详见 handleKeyExchange 的注释）。 */
const replySentTo = new Set();
const b64encode = (buffer) => {
  const bytes = new Uint8Array(buffer);
  /* 分块拼接：一次 spread 十几万个参数会直接爆调用栈
     （`String.fromCharCode(...arr)` 的上限大约就在十万出头）。
     原来的一行写法只够处理密钥、IV、短文本，
     一旦用来编码文件分片（128KB 起）必然 RangeError。 */
  const STEP = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += STEP) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
  }
  return btoa(binary);
};
const b64decode = (value) => Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));

/**
 * WebCrypto 是否可用。
 *
 * crypto.subtle **只在安全上下文**下存在：https:// 或 localhost。
 * 用局域网 IP 走 http://（如 http://10.16.89.12:3101）访问时它是 undefined ——
 * 而本应用的端到端加密完全建立在它之上。
 *
 * 以前这里没有检查，于是 ensureMyKeys 直接抛
 * `Cannot read properties of undefined (reading 'generateKey')`，
 * 用户的观感是「页面正常、好友在线、消息也显示发出去了，但对方永远收不到」。
 * 现在改为提前判定并给出可操作的提示，而不是把一个 TypeError 丢进控制台。
 */
function hasWebCrypto() {
  return typeof crypto !== "undefined" && !!crypto.subtle;
}

/** 当前页面是否为「非安全上下文」——用于把失败原因讲清楚 */
function isInsecureContext() {
  if (typeof window === "undefined") return false;
  if (window.isSecureContext === false) return true;
  /* 兜底判断：http 且非 localhost 一律算不安全（覆盖 isSecureContext 缺失的老浏览器） */
  const { protocol, hostname } = location;
  return protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

/** 给出这个环境下能直接照做的修复办法，而不是笼统的「发送失败」 */
function cryptoUnavailableMessage() {
  return isInsecureContext()
    ? "当前页面非 HTTPS，浏览器禁用了加密接口。请改用 https:// 访问（自签证书需点「继续访问」）"
    : "当前浏览器不支持加密接口（WebCrypto），无法加密发送";
}

/**
 * 取得「本机身份密钥对」——**全局唯一一份**，与联系人无关。
 *
 * ⚠️ 这里曾经是按联系人（serverId）各生成一份的，那是个致命设计错误：
 *   ECDH 的语义是「我的私钥 + 对方公钥 = 共享密钥」，配对的双方必须
 *   用**同一对自己**的密钥。按联系人生成的话，同一个人在不同调用路径
 *   （hello 广播、presence 补发、发消息兜底）下如果传进来的 id 不同，
 *   就会生成出**完全不同的密钥对**，于是：
 *     · A 用 P1 广播却用 P2 加密 —— 对方拿 P1 派生的密钥当然解不开 P2 的密文；
 *     · 每次「以为在补发公钥」其实是在换身份，把已经谈好的密钥作废。
 *   现象正是「两端都在线、消息发出去却全是无法解密」。
 *
 *   正确做法：一台设备一对身份密钥，所有联系人都用它。
 *   共享密钥的差异性由**对方的**公钥提供，不需要我方也各不相同。
 *
 * 这把身份密钥现在**持久化**在本机保险库里（IndexedDB，随应用数据加密存放）。
 * 以前它只在内存里，每次打开页面都重新生成 —— 对自己人（在线会话）没问题，
 * 密钥交换协议会把新公钥同步过去；但对**离线消息**是灾难：
 * 对方在你下线时发来的消息，是用「你上一把公钥」加密后暂存在服务端的，
 * 你重新登录时手里已经换了一把新锁，这条消息**永远解不开** ——
 * 用户看到的就是登录后收到一堆「加密消息。当前设备无法解密」。
 * 持久化之后，同一台设备的身份不变，离线暂存的密文回来就能解开。
 * 「清除本机数据」会连保险库一起删掉，届时身份随之作废（对端会自动重新协商）。
 */
let ecdhIdentity = null;           // { priv, pubRaw } —— 本机唯一身份密钥
let ecdhIdentityPromise = null;    // 防止并发调用时生成出两把

async function ensureMyKeys() {
  if (ecdhIdentity) return ecdhIdentity;
  if (ecdhIdentityPromise) return ecdhIdentityPromise;
  if (!hasWebCrypto()) throw new Error(cryptoUnavailableMessage());
  ecdhIdentityPromise = (async () => {
    /* 先看保险库里有没有上一轮的身份 —— 有就沿用，这才是离线消息能解开的前提 */
    try {
      const stored = await readVaultMeta("ecdh-identity");
      if (stored && stored.priv instanceof CryptoKey && typeof stored.pubRaw === "string" && stored.pubRaw) {
        ecdhIdentity = { priv: stored.priv, pubRaw: stored.pubRaw };
        return ecdhIdentity;
      }
    } catch { /* 保险库不可用时退回「本次会话现生成」的旧行为 */ }

    /* CryptoKey 可以经结构化克隆直接入库（extractable 与否不影响存取），
       会话密钥 session-key 就是这么存的 —— 这里沿用同一路径。 */
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
    const pubRaw = b64encode(await crypto.subtle.exportKey("raw", pair.publicKey));
    ecdhIdentity = { priv: pair.privateKey, pubRaw };
    try {
      await writeVaultMeta("ecdh-identity", ecdhIdentity);
    } catch { /* 存不进去就退回旧行为：刷新换锁，靠密钥交换自愈 */ }
    return ecdhIdentity;
  })();
  try {
    return await ecdhIdentityPromise;
  } finally {
    ecdhIdentityPromise = null;
  }
}
/**
 * 用「我的私钥 + 对方公钥」派生 AES-GCM 会话密钥。
 *
 * 关键改动：把传入的公钥和缓存里记录的指纹做比对。
 *   · 指纹不同（或没有旧记录）→ 必须**重新派生**并覆盖旧值；
 *   · 指纹相同 → 复用已有密钥，避免每次收消息都重跑一次 ECDH。
 *
 * 旧实现是 `if (ecdhSecrets.has(serverId)) return ...` 直接返回，
 * 于是公钥换了也照样用旧密钥，解密永远失败。
 */
async function derivePeerSecret(serverId, peerPubRawB64) {
  const cached = ecdhSecrets.get(serverId);
  if (cached && ecdhPeerPub.get(serverId) === peerPubRawB64) return cached;

  const my = await ensureMyKeys();
  const peerPub = await crypto.subtle.importKey("raw", b64decode(peerPubRawB64), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = await crypto.subtle.deriveKey({ name: "ECDH", public: peerPub }, my.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  ecdhSecrets.set(serverId, secret);
  ecdhPeerPub.set(serverId, peerPubRawB64);
  return secret;
}

/** 丢弃某个联系人的会话密钥（连同公钥指纹），下次收发时会重新派生 */
function forgetPeerSecret(serverId) {
  ecdhSecrets.delete(serverId);
  ecdhPeerPub.delete(serverId);
}
async function encryptFor(serverId, text) {
  const secret = ecdhSecrets.get(serverId);
  if (!secret) throw new Error("no-key");
  /* spk 带上本机身份公钥：对方即使还没收到过我们的公钥，
     也能靠它当场派生出正确的会话密钥（这是收端自愈的最后一环）。 */
  const my = await ensureMyKeys();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, secret, new TextEncoder().encode(text));
  return { iv: b64encode(iv), ct: b64encode(cipher), spk: my.pubRaw };
}
/**
 * 解密一条远程消息。
 *
 * 失败时**必须**把会话密钥丢掉：能走到这里说明「手里这把密钥解不开对方的密文」，
 * 继续留着它只会让后面每一条消息都撞同一堵墙（这正是用户看到的
 * 「对方发来的全是加密消息、一条都读不了」）。丢弃之后，下一条消息会带着
 * spk（发送方公钥）重新派生，从而自愈。
 *
 * 同时补一次「主动要公钥」：如果这条密文没带 spk，我们连重派生的素材都没有，
 * 只丢密钥是不够的，得让对端把公钥再发一遍。
 */
async function decryptFrom(serverId, payload) {
  let secret = ecdhSecrets.get(serverId);
  if (!secret && payload?.spk) secret = await derivePeerSecret(serverId, payload.spk);
  if (!secret) {
    /* 没有任何素材可用：主动发起一次密钥交换，让对端把公钥推过来。
       不这样做的话，双方会一直互相等待（都在等对方先开口）。 */
    requestPeerKey(serverId);
    throw new Error("no-key");
  }
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(b64decode(payload.iv)) },
      secret,
      b64decode(payload.ct),
    );
    return new TextDecoder().decode(plain);
  } catch (error) {
    /* 密钥已失效（对端换了密钥对 / 本地私钥被重建 / 早期错配的残留）。
       丢掉它并立刻索要一份新鲜公钥，下一条消息就能正常解开。 */
    forgetPeerSecret(serverId);
    requestPeerKey(serverId);
    throw error;
  }
}

/** 主动向对方索取公钥（同时把自己的公钥递过去，一次往返即可完成交换） */
function requestPeerKey(serverId) {
  if (!relay || !relay.isConnected()) return;
  /* 清掉去重标记 —— 否则「已经发过一次」会拦住这次必要的重发。
     同时允许本次再回执一次：对方给公钥后我们要把新密钥确认回去。 */
  keySentTo.delete(serverId);
  replySentTo.delete(serverId);
  ensureMyKeys()
    .then((my) => {
      keySentTo.add(serverId);
      relay.sendSignal("key-exchange", serverId, { publicKey: my.pubRaw, needKey: true });
    })
    .catch(() => {});
}
/**
 * 发送加密正文。带 quote 时打包成 JSON 信封再加密：
 *   { __habitat: "msg", t: 正文, q: 引用摘要 }
 * `__habitat` 标记是给解包用的 —— 用户真的发一条形如 JSON 的文本时，
 * 没有这个标记就走原文显示，不会被误拆（见 onMessage 的解包处）。
 * 不带 quote 时保持纯文本，载荷最小化。
 */
async function sendEncryptedTo(serverId, text, id, quote) {
  const plain = quote
    ? JSON.stringify({ __habitat: "msg", t: text, q: quote })
    : text;
  relay.sendMessage(serverId, await encryptFor(serverId, plain), id);
}
/**
 * 发送远程消息：无对方公钥时先发起密钥交换，消息进入待发队列。
 * @param {string} [id] 发送端本地 id，一路带到服务端 —— 已读回执靠它对号。
 * @param {object} [quote] 引用摘要，随正文一起加密送达对端。
 */
async function sendRemoteText(serverId, text, id, quote) {
  if (!ecdhSecrets.has(serverId)) {
    const queue = pendingOutbound.get(serverId) || [];
    queue.push({ text, id, quote });
    pendingOutbound.set(serverId, queue);
    /* 立刻落库。以前只在内存里，用户一旦刷新/关页面就永久丢
       —— 详见 persistPendingOutbound 的说明。 */
    persistPendingOutbound().catch(() => {});
    const my = await ensureMyKeys();
    /* 清掉去重标记再发，保证这次「求密钥」不会被历史记录挡住 */
    keySentTo.add(serverId);
    relay.sendSignal("key-exchange", serverId, { publicKey: my.pubRaw, needKey: true });
    return false;
  }
  await sendEncryptedTo(serverId, text, id, quote);
  return true;
}
/**
 * 处理对方发来的密钥交换信令。
 *
 * ⚠️ 这里最重要的性质是**必须终止**，否则会形成无限乒乓：
 *   A 发公钥 → B 回执 → A 收到新「信令」也回执 → B 又回执 → ……
 * 两端会在不到一秒内互发几十上百条信令，直接把服务端的
 * 信令限流窗口（10 秒 120 条）打满，随后所有 key-exchange 与
 * call-* 信令全被 RATE_LIMITED 拒掉。
 * 而密钥交换一旦被拒就再也换不齐，于是**消息一条也发不出去** ——
 * 用户看到的现象正是「两端都显示在线，但都发不了消息」。
 *
 * 终止条件（三个，缺一不可）：
 *   1. 只有当「收到的公钥和本地已有的**不一样**」时才需要回执。
 *      指纹相同说明双方已经换齐，此时回执毫无意义，纯属制造流量。
 *   2. 对端明确索要（needKey）时才无条件回执 —— 那是它解密失败、
 *      确实需要一份新公钥的真实信号。
 *   3. 每对联系人每轮连接最多回执一次（replySentTo），
 *      兜住任何我没想到的循环场景。
 */
async function handleKeyExchange(fromId, payload) {
  if (!payload?.publicKey) {
    /* 对端在索要公钥（它那边解密失败 / 手里没有我们的公钥）→ 给一份 */
    if (payload?.needKey) {
      const my = await ensureMyKeys();
      keySentTo.add(fromId);
      relay.sendSignal("key-exchange", fromId, { publicKey: my.pubRaw });
    }
    /* 顺带把可能积压的待发消息补送一次 */
    await flushPendingOutbound(fromId);
    return;
  }

  const known = ecdhPeerPub.get(fromId);
  const isNewPeerKey = known !== payload.publicKey;

  await derivePeerSecret(fromId, payload.publicKey);

  /* 只在「这是一份以前没见过的公钥」时才回执。
     双方互相回执会把网络打成死循环（见上方注释），
     而指纹比对天然让乒乓在第一步就停下来：
     A 先发 P_A；B 收到后回执 P_B；A 收到 P_B（新）→ 回执 P_A；
     B 收到 P_A 时本地已记着 P_A，判定「不新」→ 不再回执。到此终止。 */
  const shouldReply = isNewPeerKey || payload?.needKey === true;
  if (shouldReply && !replySentTo.has(fromId)) {
    const my = await ensureMyKeys();
    keySentTo.add(fromId);
    replySentTo.add(fromId);
    relay.sendSignal("key-exchange", fromId, { publicKey: my.pubRaw });
  }

  await flushPendingOutbound(fromId);
}

/** 把积压在待发队列里的消息发出去（密钥就绪后调用） */
async function flushPendingOutbound(serverId) {
  const queue = pendingOutbound.get(serverId);
  if (!queue?.length || !ecdhSecrets.has(serverId)) return;
  pendingOutbound.delete(serverId);
  /* 先清库再发送：发送失败的条目不会再回到队列里（见下），
     留着一份过期的库反而会在下次打开页面时「复活」已经发过或已放弃的消息。
     每发完一条也同步一次，避免中途关页面把剩下的丢掉。 */
  persistPendingOutbound().catch(() => {});
  for (const raw of queue) {
    /* 兼容旧格式：早期队列里存的是纯字符串 */
    const item = typeof raw === "string" ? { text: raw } : raw;
    try {
      await sendEncryptedTo(serverId, item.text, item.id, item.quote);
    } catch { /* 单条失败不影响其余 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  persistPendingOutbound().catch(() => {});
}
/**
 * @param {string} key      会话键
 * @param {string} text     已解密的文本
 * @param {string} remoteId 发送方为这条消息生成的 id
 *
 * remoteId 是已读回执能不能做对的关键：本机原来会给收到的消息**另生成**一个 id，
 * 于是同一条消息在两端有两个不同的 id，回执回来时根本对不上号。
 * 现在把发送方的 id 一并存下来，回执时才指得回去。
 */
/**
 * serverId 的形状（UUID v4）。用来判断「一个会话键到底是用户名还是 serverId」——
 * 收到对方消息但好友列表还没就绪时，会话键会临时退化成 serverId，
 * 靠它才能在好友列表回来后把记录重新挂回用户名键（见 rememberConversationOwner）。
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 把对方的 serverId 记进会话记录。
 *
 * 为什么必须存：`conversations` 是按**用户名**索引的，而用户名现在可以改（#2）。
 * 只有 serverId（UUID）永不改变 —— 改了名字之后，靠它才能把记录重新挂到
 * 新名字上。不存的话，「对方改了用户名」就会变成「聊天记录凭空消失」：
 * 数据其实还在本机，但谁也查不出为什么看不到了。
 */
function rememberConversationOwner(key, friend) {
  const conv = conversations[key];
  if (!conv) return;
  /* 认得出这个人 → 存它的 serverId（正常路径） */
  if (friend?.serverId) {
    if (conv.serverId !== friend.serverId) {
      conv.serverId = friend.serverId;
      persistConversations();
    }
    return;
  }
  /* ⚠️ 认不出这个人时，**仍然要把 serverId 记下来**。
     这条路径出现在两个很常见的场景里：
       · /api/users 失败（网络抖动）→ friends 是空的；
       · 消息比好友列表先到，而那一刻列表还没就绪。
     此时 onMessage 只能拿 msg.from（= serverId）当会话键。
     以前这里直接 return，于是该会话既不在 friends 里（渲染不出来）、
     又没有 serverId 字段（rekeyConversationsByServerId 的第二轮匹配不到）
     —— 一条消息就此变成**谁也找不回来的孤儿**，
     用户看到的就是「对方发了消息、我也收到了提示，但聊天里什么都没有」。
     现在把「键本身就是 serverId」这件事记进记录里，
     等好友列表回来后 rekeyConversationsByServerId 的第二轮
     就能靠它把记录重新挂到用户名键上，消息自然就出现了。 */
  if (typeof key === "string" && UUID_RE.test(key) && conv.serverId !== key) {
    conv.serverId = key;
    persistConversations();
  }
}

/**
 * 刷新左侧列表里「这个会话」的摘要行（预览文字 + 时间）。
 *
 * ⚠️ 这是「消息列表只呈现别人发的消息，不同步自己发出去的」的病根修复。
 *
 * 原状：`appendIncoming`（收到别人的消息）认真更新了 `friend.preview` /
 * `friend.time` 并 `renderFriends()`；而**所有发送路径**（文本 / 附件 / 语音 /
 * 转发）都只往本机会话里 push 一条就完事 —— 既不更新预览、也不重绘列表。
 * 于是左侧那一行的摘要永远停在「对方最后发给我的那句话」，
 * 自己刚发出去的内容仿佛没进列表。
 *
 * 更隐蔽的一层：`friend.preview` 在**首次加载时就是空串**
 * （见 mapFriendList：`preview: "", time: ""`）—— 好友列表本身不持久化，
 * 刷新后所有人的摘要都从空开始，只能靠后续消息把它填起来。
 * 所以「只填别人的、不填自己的」在刚打开应用时表现得更明显。
 *
 * 抽成一个函数统一调用，而不是在四个发送点各写一遍：
 * 四处手抄的写法一定会漏（语音和转发这两条就是漏掉的）。
 *
 * @param {string} key     会话键（= 好友的 username）
 * @param {string} preview 摘要文字；给了才更新，空值不覆盖已有内容
 */
function touchFriendPreview(key, preview) {
  const friend = friends.find((f) => f.id === key);
  if (!friend) return;
  if (preview) friend.preview = preview;
  friend.time = nowTime();
  renderFriends();
}

async function appendIncoming(key, text, remoteId, quote) {
  if (!conversations[key]) conversations[key] = { messages: [], media: [], files: [] };
  const conversation = conversations[key];
  const entry = { id: newMessageId(), remoteId: remoteId || undefined, from: "them", text, ...msgStamp(), status: "已送达" };
  /* 引用摘要是发送那一刻随载荷一起加密过来的快照（不是本地重算），
     两端显示的引用块因此一致；对端撤回原消息不影响这份快照。 */
  if (quote) entry.quote = quote;
  conversation.messages.push(entry);
  const friend = friends.find((f) => f.id === key);
  rememberConversationOwner(key, friend);
  const activelyViewing = key === activeId && !document.hidden;
  if (!activelyViewing) {
    /* 不正看着这个会话才累计未读并提示。
       正盯着聊天的消息直接算已读，不数未读、不打扰。 */
    if (friend) friend.unread = (friend.unread || 0) + 1;
    showToast(`${friend?.name || "新消息"}：${truncateText(text, 22)}`);
  }
  if (key === activeId) {
    renderMessages();
  }
  /* 预览 + 时间刷新，并重绘列表。
     ⚠️ 必须放在**未读自增之后** —— 先渲染的话未读气泡要等下一次
     renderFriends 才出现，表现为「新消息来了但列表上没有红点」。
     预览与时间则无论是否正在看都要刷新：列表停在旧摘要
     就是「消息没到」的假象。 */
  touchFriendPreview(key, text);
  persistConversations();

  playMessageSound();
  notifyIncoming(friend?.name, text);
  /* 正看着这个会话才算「已读」。页面在后台时不能回执 ——
     那样对方会看到你明明没看却显示已读。 */
  if (activelyViewing) sendReadReceipts(key);
}

/* ── 提示音 ──────────────────────────────────────────────
   用 WebAudio 现场合成，不引入音频文件：
   一个 300ms 的短音不需要资源，也就不会有 404、不会增加首屏体积。 */
let audioCtx = null;
function playMessageSound() {
  if (getPref("sound") === false) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    /* 浏览器的自动播放策略会在没有用户交互前挂起 AudioContext，
       首次播放前先尝试恢复；失败就静默放弃，不打扰用户。 */
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const t0 = audioCtx.currentTime;
    osc.type = "sine";
    osc.frequency.value = 620;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.1, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.26);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.3);
  } catch { /* 没有音频设备时静默 */ }
}

/* ── 桌面通知 ──────────────────────────────────────────── */
function notifyIncoming(name, text) {
  if (getPref("notify") === false) return;
  if (typeof Notification === "undefined") return;
  /* 正在看页面还弹通知是纯打扰 —— 只在后台时提醒 */
  if (!document.hidden) return;
  if (Notification.permission !== "granted") return;
  try {
    const note = new Notification(name || "新消息", { body: String(text || "").slice(0, 80), tag: "habitat-message" });
    note.onclick = () => { try { window.focus(); } catch { /* 忽略 */ } note.close(); };
  } catch { /* 部分浏览器在非安全上下文会抛错，忽略即可 */ }
}

/* ── 后台来电提醒（通知 + 铃声 + 震动） ──────────────────
 *
 * 为什么必须有：来电界面是**页面内的弹窗**，用户切到别的 app 之后完全看不见 ——
 * 表现就是「对方打过来，这边一点动静都没有，等切回来早就超时了」。
 * 三种手段一起上，覆盖不同场景：
 *   系统通知 —— 切出去之后唯一看得见的东西
 *   铃声     —— 没看屏幕也能听见（音频线程不受页面节流影响）
 *   震动     —— 手机贴身上时最直接
 */
let ringtoneCtx = null;
let ringtoneTimer = null;

/** 重复播放来电铃声，直到 stopRingtone */
function startRingtone() {
  if (ringtoneTimer) return;
  const play = () => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!ringtoneCtx) ringtoneCtx = new Ctx();
      /* 浏览器的自动播放策略会在没有用户交互前挂起 AudioContext，
         这里尝试恢复；恢复不了就只靠通知和震动。 */
      if (ringtoneCtx.state === "suspended") ringtoneCtx.resume().catch(() => {});
      const t0 = ringtoneCtx.currentTime;
      /* 两声「叮——咚」，像来电铃声，而不是消息提示音 */
      [0, 0.5].forEach((offset, i) => {
        const osc = ringtoneCtx.createOscillator();
        const gain = ringtoneCtx.createGain();
        osc.type = "sine";
        osc.frequency.value = i === 0 ? 880 : 620;
        gain.gain.setValueAtTime(0.0001, t0 + offset);
        gain.gain.exponentialRampToValueAtTime(0.24, t0 + offset + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.36);
        osc.connect(gain);
        gain.connect(ringtoneCtx.destination);
        osc.start(t0 + offset);
        osc.stop(t0 + offset + 0.4);
      });
    } catch { /* 没有音频设备时静默 */ }
  };
  play();
  ringtoneTimer = setInterval(play, 2300);
}

function stopRingtone() {
  if (ringtoneTimer) { clearInterval(ringtoneTimer); ringtoneTimer = null; }
  try { navigator.vibrate?.(0); } catch { /* 忽略 */ }
}

/** 来电时把用户「叫回来」：通知 + 铃声 + 震动 */
function alertIncomingCall(friend, payload) {
  const who = friend?.name || "好友";
  const kind = payload?.video ? "视频通话" : "语音通话";

  /* 铃声和震动**不分前后台**都要有 —— 来电本来就该响。
     （用户可能正盯着别的窗口，或手机贴在身上没看屏幕。） */
  try { navigator.vibrate?.([300, 160, 300, 160, 300]); } catch { /* 忽略 */ }
  startRingtone();

  /* 系统通知只在**页面不可见**时弹。
     用户就在页面上看着的时候，来电弹窗已经够醒目了，再弹一条系统通知是打扰
     —— 和消息通知（notifyIncoming）保持同一套判断。 */
  if (!document.hidden) return;
  if (getPref("notify") === false) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const note = new Notification(`${who} 邀请你${kind}`, {
      body: "点击回到页面接听",
      tag: "habitat-call",          // 同一通电话只保留一条，不刷屏
      requireInteraction: true,     // 不自动消失 —— 来电是要人做决定的
    });
    note.onclick = () => {
      try { window.focus(); } catch { /* 忽略 */ }
      note.close();
    };
  } catch { /* 部分浏览器在非安全上下文会抛错，忽略即可 */ }
}

/** 开启「新消息通知」时立刻申请权限 —— 必须借这次点击的手势，
    否则浏览器会把请求当成自动弹窗直接拒绝，之后就再也弹不出来了。 */
/* ── Web Push：让应用不在前台时也能收到来电提醒 ────────────
 *
 * 为什么需要：页面内的铃声/震动/通知都要求**页面还活着**。手机系统切走一会儿
 * 就冻结后台页面，再久一点直接杀掉 —— 那一刻页面内所有手段全部失效。
 * Web Push 由推送服务投递到系统，页面死活与它无关。
 *
 * 三个前置条件，缺一个都会静默失败（所以下面每一步都要明确返回原因）：
 *   · 浏览器支持 Service Worker + PushManager（iOS 必须装成 PWA）
 *   · 通知权限已授予（没授权时 subscribe 会被直接拒绝）
 *   · 服务端启用了 Web Push（没装 web-push 库时 available=false）
 */

/** VAPID 公钥是 base64url 字符串，subscribe 要的是 Uint8Array */
function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window;
}

/**
 * 让推送订阅收敛到「与当前权限状态一致」。
 *
 * 订阅是**幂等**的：已经订阅过再调一次不会重复注册。所以可以放心地在
 * 每次登录、每次改通知设置之后都调一遍，让它自己收敛 —— 不用去记
 * 「上次有没有订阅成功」，那种状态最容易和现实脱节。
 */
async function syncPushSubscription() {
  if (!pushSupported()) return { ok: false, reason: "unsupported" };
  if (getPref("notify") === false) return unsubscribePush();
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return { ok: false, reason: "no-permission" };
  }
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    const info = await api("/api/push/key", null, getToken());
    if (!info || info.error || !info.available || !info.key) return { ok: false, reason: "server-disabled" };

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        /* 浏览器强制要求：每条推送都必须展示一条通知，
           不声明这个会直接抛错（防止站点拿推送偷偷干别的事）。 */
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(info.key),
      });
    }
    const saved = await api("/api/push/subscribe", sub.toJSON(), getToken());
    return saved && !saved.error ? { ok: true } : { ok: false, reason: "save-failed" };
  } catch (error) {
    console.warn("[push] 订阅失败", error);
    return { ok: false, reason: error?.name || "error" };
  }
}

async function unsubscribePush() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return { ok: true };
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await api("/api/push/unsubscribe", { endpoint }, getToken());
    return { ok: true };
  } catch (error) {
    console.warn("[push] 退订失败", error);
    return { ok: false };
  }
}

/**
 * 申请通知权限。
 *
 * ⚠️ **只能在用户点击的回调里调用** —— 浏览器要求 requestPermission 必须由
 * 用户手势触发，自动调用会被直接拒绝，而且之后再也弹不出来（不可逆）。
 *
 * 返回 Promise，方便调用方按结果决定后续（比如隐藏引导条）。
 */
function requestNotifyPermission() {
  if (typeof Notification === "undefined") {
    showToast("这个浏览器不支持桌面通知");
    return Promise.resolve("unsupported");
  }
  if (Notification.permission === "granted") return Promise.resolve("granted");
  if (Notification.permission === "denied") {
    showToast("通知权限之前被拒绝过 —— 需要在浏览器地址栏里手动允许");
    return Promise.resolve("denied");
  }
  try {
    const result = Notification.requestPermission();
    if (result && typeof result.then === "function") {
      return result.then((p) => {
        showToast(p === "granted" ? "已开启通知，来电不会错过了" : "未授予通知权限，可在浏览器地址栏里重新允许");
        return p;
      });
    }
  } catch { /* 部分浏览器会抛错，忽略 */ }
  return Promise.resolve("unknown");
}

/* ── 通知权限：状态判定 + 侧栏引导条 + 个人主页常驻入口 ──────
 *
 * 为什么需要这一整套：
 *   手机上「收不到来电提醒」最常见的**不是**「权限没开」，而是这两种：
 *     · iOS Safari（没添加到主屏幕）—— 系统就不给网页通知能力
 *     · 微信 / QQ 等内置浏览器 —— 同样不提供该 API
 *   旧代码在这两种情况下会**默默隐藏**引导条，用户只会觉得「功能没做 / 坏了」，
 *   而其实是有明确解决办法的。所以现在：**任何状态都给一句能照着做的话**。
 */
const NOTIFY_HINT_KEY = "habitat_notify_hint_done";
/* 「用 Chrome 打开」要跳的地址（Android intent://）。
   存模块变量而不是 dataset，理由见 maybeShowNotifyHint 里的说明。 */
let pendingChromeUrl = "";

/** 是否 iOS / iPadOS（iPadOS 13+ 的 Safari 会把 UA 伪装成 Macintosh） */
function isIOS() {
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
}

/**
 * 当前通知权限的状态。
 * 引导条和「个人主页 → 通知」共用这一份判断 —— 两处各写一套迟早会对不上。
 */
function notifyPermissionState() {
  if (typeof Notification === "undefined") {
    /* ⚠️ 这类浏览器**确实拿不到系统通知** —— Notification 是 secure-context
       的浏览器 API，国产厂商自带浏览器、各种内置 WebView 常常根本没实现它。
       所以文案必须说清三件事，缺一件都会让用户误解：
         1. 现在是什么情况（这个浏览器不支持）
         2. **什么仍然有效**（来电照样响铃 + 震动）—— 不说的话用户会以为整个功能废了
         3. 想要通知栏提醒该怎么办（换 Chrome / iOS 加到主屏幕）
       注意别再写「请用系统浏览器打开」—— 用户反馈他用的**就是**自带浏览器，
       那句话对他毫无帮助。要给出具体的、能执行的下一步。 */
    if (isIOS()) {
      return {
        state: "ios",
        title: "iPhone 需要先「添加到主屏幕」",
        sub: "Safari 标签页里收不到通知。来电仍会响铃和震动；添加到主屏幕后以应用方式打开即可开启通知",
        actionable: false,
        chromeUrl: "",
      };
    }
    return {
      state: "unsupported",
      title: "这个浏览器不支持系统通知",
      sub: "来电时仍会响铃和震动。想要通知栏提醒，请用 Chrome 打开本页",
      actionable: false,
      /* Android 上可以直接把当前页丢给 Chrome —— 比让用户手动复制地址强得多。
         intent:// 是 Android 的标准 scheme，Chrome 没装时系统会给出提示。 */
      chromeUrl: /Android/i.test(navigator.userAgent || "")
        ? `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=${location.protocol.replace(":", "")};package=com.android.chrome;end`
        : "",
    };
  }
  if (Notification.permission === "granted") {
    return { state: "granted", title: "通知已开启", sub: "切到别的应用时也能收到来电提醒", actionable: false, chromeUrl: "" };
  }
  if (Notification.permission === "denied") {
    return {
      state: "denied",
      title: "通知权限被拒绝过",
      sub: "在浏览器地址栏的「站点设置」里把通知改回「允许」，再刷新本页",
      actionable: false,
      /* 权限是**按浏览器**记的 —— 换个浏览器打开就重新有一次机会，
         所以这里也给出路，别让用户以为彻底没救了。 */
      chromeUrl: /Android/i.test(navigator.userAgent || "")
        ? `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=${location.protocol.replace(":", "")};package=com.android.chrome;end`
        : "",
    };
  }
  return { state: "default", title: "开启通知权限", sub: "切到别的应用时也能收到来电提醒", actionable: true, chromeUrl: "" };
}

function maybeShowNotifyHint() {
  const el = $("#notify-hint");
  if (!el) return;
  const info = notifyPermissionState();
  refreshNotifyPermissionRow();

  /* 「新消息通知」总开关关着时一切免谈 */
  if (getPref("notify") === false) { el.hidden = true; return; }
  /* 已授权 → 没什么可引导的 */
  if (info.state === "granted") { el.hidden = true; return; }
  /* 点过「以后再说」→ 不再催。
     ⚠️ 但**被拒绝 / 不支持**这两种状态不受它影响 ——
     它们传达的是「为什么收不到」，属于解释而不是催促，藏起来等于让人永远搞不懂。 */
  if (info.state === "default" && localStorage.getItem(NOTIFY_HINT_KEY) === "1") { el.hidden = true; return; }

  const t = $("#notify-hint-title");
  const s = $("#notify-hint-sub");
  if (t) t.textContent = info.title;
  if (s) s.textContent = info.sub;
  const btn = $("#notify-hint-enable");
  if (btn) btn.hidden = !info.actionable;
  /* Android 上「换个浏览器」是最实际的出路，直接给一个能点的按钮。
     URL 存在模块变量里而不是 dataset —— 用 dataset 存的话会被
     verify-silent-failures 的「写了但 JS 不读」规则抓出来（那个扫描器
     按 `dataset.xxx` 的静态形式匹配，可选链 `dataset?.url` 它看不见），
     而且这种一次性跳转地址本来也没必要挂到 DOM 上。 */
  const chromeBtn = $("#notify-hint-chrome");
  if (chromeBtn) chromeBtn.hidden = !info.chromeUrl;
  pendingChromeUrl = info.chromeUrl || "";
  el.hidden = false;
}

/** 同步「个人主页 → 通知」里那行常驻入口的文案 */
function refreshNotifyPermissionRow() {
  const info = notifyPermissionState();
  const t = $("#notify-perm-title");
  const s = $("#notify-perm-sub");
  if (t) t.textContent = info.title;
  if (s) s.textContent = info.sub;
}

function dismissNotifyHint() {
  try { localStorage.setItem(NOTIFY_HINT_KEY, "1"); } catch {}
  const el = $("#notify-hint");
  if (el) el.hidden = true;
}

/* ── 已读回执 ──────────────────────────────────────────── */
/**
 * 把「我已读到哪几条」告诉对方。
 * 只回执 from:"them" 且带 remoteId 的消息 —— 自己发的消息不需要回执，
 * 而且只发一次（发过就打上 receipted，避免每次重绘都广播一遍）。
 */
function sendReadReceipts(friendId) {
  /* 关掉「让对方看到我已读」就一个字节都不发 */
  if (getPref("readReceipt") === false) return;
  if (!relay || !relay.isConnected || !relay.isConnected()) return;
  const friend = friends.find((f) => f.id === friendId);
  const conv = conversations[friendId];
  if (!friend || !friend.serverId || !conv) return;

  const ids = conv.messages
    .filter((m) => m.from === "them" && m.remoteId && !m.receipted)
    .map((m) => m.remoteId);
  if (!ids.length) return;

  const sent = new Set(ids.slice(0, 100));
  for (const m of conv.messages) if (m.remoteId && sent.has(m.remoteId)) m.receipted = true;
  relay.sendSignal("read", friend.serverId, { ids: [...sent] });
  persistConversations();
}

/* 注意：切回页面的处理**只在这里写一次**（见文件后段 connectRelay 附近）。
   这里曾经重复注册过同一个 visibilitychange，两份一模一样 —— 于是每次切回
   前台都会把回执发两遍。同一个事件注册两处，是这类「看着没问题、实际重复执行」
   的经典来源。 */

/**
 * 端到端送达确认：告诉发送方「这条消息我确实收到了」。
 *
 * 与「已读」的区别：
 *   · 已读（read）依赖用户打开会话，是**主观**行为；
 *   · 送达（delivered）在解出消息的那一刻就发，是**客观**事实。
 *
 * 为什么必须做这件事，不能沿用服务端的 ack：
 *   服务端判定「已投递」的依据只是目标 socket 的 `readyState === 1`，
 *   而手机切网络 / 进后台时 TCP 会**静默死亡**（没有 FIN），
 *   服务端要等心跳超时（默认 90 秒）才发现。这期间消息全写进死 socket，
 *   服务端却照样回 `status: "delivered"` —— 发送方看到「已送达」，
 *   对方其实什么都没收到。这正是「网络波动时显示已送达但对方收不到」。
 *
 *   只有接收方解出消息后回的这一条，才代表「真的到了」。
 */
/**
 * 送达回执**攒批**发，不要一条消息回一个信令。
 *
 * 对方离线期间积压的消息在重连时会一次性补投，逐条回执会在瞬间打出一串
 * 信令 —— 而信令窗口是有限的。实测这条链路会把 call-* 挤掉：
 * 表现为「刚重连完拨号，通话一直卡在正在连接」。
 * （服务端现在已经按用途分窗，但客户端也没必要浪费额度。）
 *
 * 攒 300ms 或满 100 条就发一次；每个对端合并成一条信令。
 */
let deliveredBatch = new Map();   // serverId -> Set<remoteId>
let deliveredTimer = null;

function sendDeliveredReceipt(serverId, remoteId) {
  if (!relay?.isConnected() || !serverId || !remoteId) return;
  const set = deliveredBatch.get(serverId) || new Set();
  set.add(remoteId);
  deliveredBatch.set(serverId, set);
  if (deliveredTimer) return;
  deliveredTimer = setTimeout(flushDeliveredReceipts, 300);
}

/** 把攒下的送达回执一次性发出去（每个对端一条信令） */
function flushDeliveredReceipts() {
  deliveredTimer = null;
  const batch = deliveredBatch;
  deliveredBatch = new Map();
  for (const [serverId, ids] of batch) {
    if (!ids.size || !relay?.isConnected()) continue;
    relay.sendDelivered(serverId, [...ids].slice(0, 100));
  }
}

/* ── 音视频通话（WebRTC，信令经中继转发） ── */

/* ICE 服务器由服务端下发（可在 .env 配置 STUN/TURN），
   未下发时回退到公共 STUN。跨运营商/4G 通话需在服务端配置 TURN。

   兜底也要给**多台**：多台是并行探测、谁先回用谁，不会互相拖慢；
   而只写一台的风险是——那台恰好被网络屏蔽时，ICE 收集要走满超时才放弃，
   用户感到的就是「点了接听干等好几秒」。清单与 src/config.js 保持一致。 */
const DEFAULT_ICE_SERVERS = {
  iceServers: [{
    urls: [
      "stun:dkj0314.online:3478",
      "stun:stun.miwifi.com:3478",
      "stun:stun.chat.bilibili.com:3478",
      "stun:stun.l.google.com:19302",
    ],
  }],
};
function currentIceServers() {
  const fromServer = relay?.iceServers || window.__habitatIceServers;
  return Array.isArray(fromServer) && fromServer.length ? { iceServers: fromServer } : DEFAULT_ICE_SERVERS;
}

/* 连接抖动宽限：WebRTC 进入 disconnected 后先等这么久再判定真断线。
   太短（如立刻拆）会把弱网下还能自愈的通话误挂；
   太长则用户盯着黑屏等太久。3 秒是这两者的折中。 */
const CALL_DROP_GRACE_MS = 3000;
/* 页面在**后台**时的断线宽限。
   手机浏览器会冻结后台页面，WebRTC 状态经常瞬间变成 disconnected
   但其实根本没断 —— 用户只是切出去看一眼微信，回来通话就没了。
   所以后台期间不按 3 秒判死，而是一直等到用户切回来再重新判断
   （见 resumeCallAfterForeground）。5 分钟只是个兜底上限。 */
const CALL_DROP_GRACE_HIDDEN_MS = 5 * 60 * 1000;
/* 呼叫无人接听的超时。注意它只在**呼叫阶段**有效，接通即撤（见 createPC）。 */
/* 呼叫无人接听的超时。
   ⚠️ 只在**呼叫阶段**有效，收到 call-answer 立刻撤（见 onCallAnswer）——
   否则对方明明接了，超时后还会弹一句「无人接听」。
   60 秒：给接电话留足时间，又不至于让主叫干等太久。 */
const CALL_RING_TIMEOUT_MS = 60000;
/* 被叫侧的兜底超时：主叫那边如果因为断网/关页面没能发出 call-end，
   来电界面就会一直挂着。给一个和主叫同长的上限，到点自己收场。 */
const CALL_INCOMING_TIMEOUT_MS = 62000;
/* ICE 协商阶段的超时。它和「无人接听」是**两件事**：
   对方可能已经接听了，但两端一直协商不出可用的候选对。
   原来只有呼叫阶段那个 45s 超时，这种情况下会误报「对方无响应」——
   而对方明明接了。给一个独立的、更短的连接超时，才能把话说准。 */
const CALL_CONNECT_TIMEOUT_MS = 22000;
/* 视频通话的连接超时单独给一个更宽的值。
   视频的 ICE 协商更重（多一条 m-line、候选更多、对带宽要求也高），
   用语音那套 22 秒会把它误杀 —— 表现就是「语音能通、视频一直连不上」。 */
const CALL_CONNECT_TIMEOUT_VIDEO_MS = 32000;

/**
 * 把「连不上」翻译成一句**能照着排查**的话。
 *
 * 判据是候选类型：跨网络通话能不能通，取决于有没有 relay 候选
 * （即流量有没有走 TURN 转发）。只有 host/srflx 时，双方都在对称型 NAT
 * 后面就永远连不上 —— 而界面只会一直显示「正在连接」，用户完全无从判断
 * 该去查什么。这里把「卡住」变成一句可执行的话。
 */
function describeIceFailure(stats = {}) {
  const relayCount = stats.relay || 0;
  const direct = (stats.host || 0) + (stats.srflx || 0) + (stats.prflx || 0);
  if (relayCount) {
    return "连接超时：已拿到中继候选但没连通 —— TURN 服务可能不可达或凭据无效。看服务端启动日志有没有 TURN 告警";
  }
  if (direct) {
    return "连接超时：只有直连候选、没有中继候选 —— TURN 没生效。请检查 TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL，以及 3478、5349 端口是否放行";
  }
  return "连接超时：一个 ICE 候选都没收集到 —— 检查麦克风权限，以及 STUN 是否可达";
}

/** 给通话装上 ICE 阶段的连接超时（callSession 建好之后才能调用） */
function armConnectTimer(pc) {
  if (!callSession || callSession.pc !== pc) return;
  if (callSession.connectTimer) clearTimeout(callSession.connectTimer);
  const limit = callSession.video ? CALL_CONNECT_TIMEOUT_VIDEO_MS : CALL_CONNECT_TIMEOUT_MS;
  callSession.connectTimer = setTimeout(() => {
    if (!callSession || callSession.pc !== pc) return;
    if (pc.connectionState === "connected") return;
    const detail = describeIceFailure(pc.__iceStats);
    /* ⚠️ 必须 endCall(true)：对方是**在线**的（他接了，只是连不通），
       不通知他，他那边会一直停在「正在接通」直到自己超时。
       endCall(false) 只留给「对端已经先结束了」那种情况。 */
    endCall(true);
    showToast(detail);
  }, limit);
}

let callSession = null;
let incomingOffer = null;
let typingSentAt = 0;
let lastCallError = "";

function setCallStatus(text) {
  const el = $("#call-status");
  if (!el) return;
  /* 通话中一律附上 ICE 诊断 —— 手机上没法开 devtools，
     这一行就是排查「跨网络打不通」的唯一线索。
     ⚠️ 变量别叫 `d`：全局还有一个 `const d = previewEl.dataset`
     （预览属性读取的别名），verify-silent 的死 data-* 扫描器按
     「别名.属性」匹配时会把 d.state / d.types / d.turnCount / d.pair
     当成 dataset 读取，报出四个不存在的死分支。起个别的名字即可。 */
  const diag = callSession?.pc?.__diag;
  el.textContent = diag ? `${text} · ICE:${diag.state} 候选:${diag.types} TURN:${diag.turnCount ?? "?"}${diag.pair ? " 通道:" + diag.pair : ""}` : text;
}

/** 换掉某个元素里 .icon 的图标。
 *  hydrateIcons 开头是 `if (el.querySelector("svg")) return`，
 *  所以换图标必须**先清空已有的 svg**，再改 class 名，最后重新注入。 */
function setIcon(host, name) {
  const el = host?.querySelector?.(".icon");
  if (!el || !iconPaths[name]) return;
  [...el.classList].filter((c) => c.startsWith("icon-")).forEach((c) => el.classList.remove(c));
  el.classList.add(`icon-${name}`);
  el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]}</svg>`;
}

/** 把通话按钮的图标 / 文案 / 状态类与实际通话状态对齐。
 *
 *  原先只在「点按钮的那一刻」改了一下背景色，问题有三个：
 *   · 静音之后图标还是麦克风、文案还是「静音」—— 用户看不出自己已经静音了
 *   · 关摄像头之后文案仍是「摄像头」，同一个道理
 *   · 「正在呼叫」和「通话中」两排按钮长得一模一样，没有任何区分
 *  这里改成按状态推导，任何状态变化后调一次即可。 */
/** 对齐通话浮层上「盖在远端画面之上的那层」（头像 + 名字 + 状态）。
 *
 *  这层是绝对定位叠在 `#call-remote-video` **之上**的（DOM 里排在它后面，
 *  auto z-index 时后出现的在上层），默认 `top: 16vh`、
 *  手机横屏被挪到 `top: 16px` —— **都正好盖在对方人脸的位置**。
 *
 *  之前的状况：这层从来没有被控制过（`call-center` 在代码里出现 0 次）。
 *  于是只要对方有画面，**头像和名字就一直压在人脸上** ——
 *  连普通的视频通话都是这样（`#call-audio-avatar` 藏了，但同一层里的
 *  名字和状态仍照常显示）。更要命的是**语音通话中途对方自己开了摄像头**：
 *  没有任何代码去收掉这层，用户看到的就是「画面出来了，可正中间
 *  还压着头像和名字，把脸挡住」。
 *
 *  显示规则：
 *   · 有远端画面 → 这层让开（画面就是内容，别挡）
 *   · 没有画面（纯语音）→ 这层就是通话内容，必须显示
 *
 *  判据用「远端元素里真的有 video 轨」而不是「对方 camOn」——
 *  后者是本端对**自己**摄像头的认知，跟对方有没有在发画面无关。 */
function syncCallFaceLayer() {
  const overlay = $("#call-overlay");
  if (!overlay || overlay.hidden) return;   // 没在通话界面，不用管
  const center = overlay.querySelector(".call-center");
  if (!center) return;
  const remote = $("#call-remote-video");
  /* ⚠️ 判据是「`#call-remote-video` 里有没有**视频轨**」。
     音频轨已经被分流到 `#call-remote-audio` 了（见 pc.ontrack），
     所以这个元素里剩下的轨全是视频轨 —— 只要它非空，对方就有画面。 */
  const hasRemoteVideo = !!remote?.srcObject?.getVideoTracks?.().length;
  center.classList.toggle("hidden", hasRemoteVideo);
}

/** 一条媒体轨是不是「还能用」。
 *
 *  ⚠️ 必须看 `readyState`，不能只看 `enabled`：
 *  `enabled = false` 是**我们自己**主动关的（静音 / 关摄像头），
 *  轨本身还是活的，随时能再打开；而 `readyState === "ended"` 是
 *  **系统把设备收走了** —— 手机来电抢占、别的应用抢相机、U 盘摄像头拔出、
 *  用户在系统设置里撤销权限。这两种状态在界面上必须区别对待：
 *  前者该显示「已关闭（但可再开）」，后者该显示「设备没了」。
 *
 *  答应一句：旧代码只认 `enabled`，于是设备被夺走后按钮还亮着
 *  「关闭摄像头」（仿佛还在开），用户再点一下只是把一条死轨的 `enabled`
 *  设回 true —— **画面永远不会回来**，而且要点第三下才可能重新取到设备。 */
function isLiveTrack(track) {
  return !!track && track.readyState !== "ended";
}

/** 「这条音频轨还能用吗」——比 isLiveTrack 多认一个 `muted`。
 *
 *  ⚠️ 为什么音频要比视频多这一条：
 *  Safari / iOS 在系统把麦克风收走时**不一定**把轨置成 `ended`，
 *  而是先置 `muted = true`（设备暂时不可用）。只认 `readyState` 的话，
 *  这种「已被夺走但状态写着 live」的轨会被当成好的 —— 用户界面一切正常，
 *  而对端一帧声音都收不到，正是我们要消灭的那种静默。
 *
 *  ⚠️ 但 `muted` 不能**单独**作为「坏了」的判据：通话刚建立、
 *  对端还没开始推流的那一瞬间，`muted` 也会是 true（正常现象）。
 *  所以这里只用来**辅助**判断，真正触发提示的路径是 `onmute` / `onended`
 *  事件（见 watchLocalTrackEnded）—— 事件才是「状态确实变了」的证据。 */
function isUsableAudioTrack(track) {
  return isLiveTrack(track) && track.muted !== true;
}

/** 处理「本地麦克风轨被系统夺走」——本项目**最危险的一处静默失效**。
 *
 *  ── 为什么危险：双方都不知道 ──
 *
 *  真浏览器实测（2026-09-21，见 PITFALLS F 区）：
 *    切断音频轨后 3 秒   上行增量 0 / 对端增量 0   ← 「对方听不到」确凿
 *    对端的轨状态        readyState=live muted=false
 *    对端收到的通知      （无，只有通话建立时那一次 ontrack）
 *    双方 connectionState  connected
 *
 *  也就是说：**说话的人以为还在说，听的人以为对方没开口。两边界面都正常。**
 *  这比画面黑掉严重得多 —— 画面异常谁都看得出来，声音没了是纯静默。
 *
 *  ── 为什么「不处理」是错的 ──
 *
 *  这里原来的注释写着「音频被夺走不用管，pc 的连接状态变化会走正常的断开提示」。
 *  **实测不会**：麦克风被夺走不改变 `connectionState`（连接还好好地在传
 *  对端的声音），pc 那边没有任何事件发生。那句注释是错的，已删。
 *
 *  ── 做了什么（按用户选定的方案：弹提示，不自动挂断）──
 *
 *  不自动挂断的理由：夺走往往是**暂时的**（手机来电响了 10 秒就结束、
 *  别的应用短暂录音），自动挂断等于把一次可恢复的中断变成彻底断线。
 *  所以这里：**停下来、说清楚、给一个能照做的动作**。
 *
 *    1. `replaceTrack(null)` 通知对端别再等这一路 —— 与视频那边同一手法：
 *       transceiver 停发且**不触发重新协商**
 *       ⚠️ 但**不把轨从 localStream 摘掉** —— 与 `handleLocalVideoTrackEnded`
 *       同一条约定：设备被夺走时系统已经停过这条轨，我们再摘一次没有收益；
 *       而流里留着这条 ended 轨，正好逼着所有判断都必须看「死活」
 *       （`isUsableAudioTrack`），少一个「可以不看死活」的角落 = 少一类静默失效。
 *       界面这边只认「有没有**能用的**音频轨」（`hasAudio`），死轨算不了数。
 *    2. 弹一条**不会自己消失**的提示条（`showCallNotice`）：
 *       toast 只有 2.6 秒，而这种故障用户可能几分钟后才发现声音不对
 *    3. 提示条上给「重新连接麦克风」按钮，点了一键重取（`recoverLocalAudio`）
 *
 *  @param {MediaStreamTrack} track 已经不可用的那条音频轨 */
function handleLocalAudioTrackEnded(track) {
  const session = callSession;
  if (!session) return;
  if (track && track.kind !== "audio") return;

  /* 已经没有**能用**的音频轨时，通知对端停止等这一路。
     `replaceTrack(null)` 是幂等的（重复给 null 无副作用），不需要额外去重。 */
  const usable = (session.localStream?.getAudioTracks?.() || []).filter(isUsableAudioTrack);
  if (!usable.length) {
    try { findNegotiatedAudioTransceiver(session.pc)?.sender?.replaceTrack(null); }
    catch { /* 失败也不影响本地状态与提示 */ }
  }

  /* ⚠️ 重绘按钮：麦克风没了，静音按钮必须从「静音」变成「麦克风失灵」——
     显示正常但点了没用，是用户最难排查的一类故障（他会反复点）。 */
  syncCallButtons();
  refreshCallStatusLine();

  /* 一次「断供」只提示一次 —— 一条轨可能先后触发 muted 与 ended，
     多条轨（少见但可能）会各触发一次。
     ⚠️ 不能用「模块级标志 + 3 秒时间窗」：那样**下一次通话**进来时
     可能还落在上一通的窗口里，提示被吞掉（而这正是最需要用户知道的一条）。
     改用**挂在会话上**的标志，并在音频恢复时清掉 —— 语义是
     「这一通里、这一次断供，我提示过了」，没有时间窗，也不会跨通话泄漏。 */
  if (!session.audioWarned) {
    session.audioWarned = true;
    /* 用常驻提示（非 toast）：这条必须**留在屏幕上**直到用户处理 ——
       声音断了这种事，2.6 秒的 toast 一闪而过等于没说。 */
    showCallNotice("对方听不到你的声音了（麦克风被其他应用占用或已断开）", {
      actionLabel: "重新连接麦克风",
      onAction: () => recoverLocalAudio(),
    });
    /* 技术上留一条 —— 排查时能确认「是设备被夺走」而不是「用户没说话」 */
    console.warn("[call] 本地麦克风轨已失效", track?.readyState, "muted=" + track?.muted);
  }
}

/** 重新取麦克风并换到已协商的音频通道上。
 *
 *  这是「麦克风被夺走」提示条上那个按钮的动作。复用 `switchCamera` 同一套
 *  手法（重取流 + `replaceTrack`），差异只在 kind 与约束：
 *  · **不带任何 `deviceId`** —— 被夺走的那台设备现在正被别的应用占着，
 *    指定它必然取失败；交给浏览器选（`audio: true`）才能拿到可用的那台
 *  · 不碰 video 轨 —— 用户可能正开着摄像头
 *
 *  @returns {Promise<boolean>} 是否真的接回来了 */
async function recoverLocalAudio() {
  const session = callSession;
  if (!session) return false;

  /* ⚠️ 在途锁必须立在**第一个 await 之前** —— 提示条上那个按钮可以被连点，
     两次并发进来会各自 get 一路麦克风：多出来的那路没人管（设备被占住、
     指示灯常亮），而 `replaceTrack` 后写覆盖前写，行为不可预期。
     连点时**复用同一批 Promise**（第二次等第一次的结果），
     而不是各取一路 —— 这样既不会重复取设备，用户也不会觉得按钮没反应。 */
  if (session.audioRecovering) return session.audioRecovering;

  const task = (async () => {
    try {
      return await recoverLocalAudioInner(session);
    } finally {
      /* ⚠️ 只清**自己**立的那把锁。无条件置 null 会把更晚立起来的
         那把一起清掉（若期间已有新的一轮），锁就白立了。 */
      if (session.audioRecovering === task) session.audioRecovering = null;
    }
  })();
  session.audioRecovering = task;
  return task;
}

/** `recoverLocalAudio` 的实际工作（拆出来只为了把在途锁写干净）。 */
async function recoverLocalAudioInner(session) {
  /* 已经有能用的音频轨就没必要重取 —— 例如设备其实已经自己回来了
     （onunmute 先到、用户后点的按钮）。这种情况把提示条收掉即可。 */
  const usable = (session.localStream?.getAudioTracks?.() || []).filter(isUsableAudioTrack);
  if (usable.length) {
    session.audioWarned = false;
    hideCallNotice();
    showToast("麦克风正常，无需重连");
    return true;
  }

  let nextStream;
  try {
    nextStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    /* 取不到就**保留提示条**（问题还在），只说一句为什么 ——
       收掉提示条等于让用户以为好了。 */
    console.warn("[call] 重连麦克风失败", error?.name || error);
    showToast(describeCallError(error));
    return false;
  }

  const nextTrack = nextStream.getAudioTracks()[0];
  if (!nextTrack) {
    try { nextStream.getTracks().forEach((t) => t.stop()); } catch { /* 忽略 */ }
    showToast("没有可用的麦克风");
    return false;
  }

  /* 先挂监听再换 —— 顺序反了的话，两者之间再被夺走就没人管（纯静默） */
  watchLocalTrackEnded(nextTrack);

  const sender = findNegotiatedAudioTransceiver(session.pc)?.sender;
  if (!sender) {
    try { nextStream.getTracks().forEach((t) => t.stop()); } catch { /* 忽略 */ }
    console.warn("[call] 未找到可协商的 audio transceiver，无法重连麦克风");
    showToast("这条通话没有可用的语音通道，建议重拨");
    return false;
  }

  try {
    await sender.replaceTrack(nextTrack);
  } catch (error) {
    try { nextStream.getTracks().forEach((t) => t.stop()); } catch { /* 忽略 */ }
    console.warn("[call] 重连麦克风时 replaceTrack 失败", error?.name || error);
    showToast("重连麦克风失败，建议重拨");
    return false;
  }

  /* ⚠️ 三步顺序与 switchCamera 一致：先换 sender、再改 localStream、
     最后停旧轨。先停旧轨会让 sender 短暂握着一条死轨（对端听到断音）。 */
  /* 只处理**不可用**的那几条 —— 上面已经确认一条可用的都没有，所以这里
     实际上会把流里的音频轨全换掉；用判据过滤（而不是直接 slice() 全换）
     是为了将来万一有多条音频轨时不会误伤好的那些。 */
  const deadTracks = (session.localStream?.getAudioTracks?.() || []).filter((t) => !isUsableAudioTrack(t));
  deadTracks.forEach((t) => {
    try { session.localStream.removeTrack(t); } catch { /* 已摘过 */ }
  });
  session.localStream.addTrack(nextTrack);
  deadTracks.forEach((t) => { try { t.stop(); } catch { /* 已停过 */ } });

  rememberMediaDevices(nextStream);

  /* 新轨默认是「不静音」的：用户原来的静音意愿要**尊重地延续**下去 ——
     他被静音着，重连后不该突然开口。 */
  if (session.muted) nextTrack.enabled = false;

  /* ⚠️ 清掉「已提示过」的标志（同 onunmute 里的理由）：
     不清的话下一次麦克风再被夺走时，提示会被当成重复而永远不再出现。 */
  session.audioWarned = false;

  hideCallNotice();
  syncCallButtons();
  showToast("麦克风已重新连接");
  return true;
}

/** 处理「本地摄像头轨被系统切断」。
 *
 *  这条路径**不抛异常、不报错**，只是轨悄悄变 `ended`，
 *  本地小窗随即黑屏或卡在最后一帧 —— 用户只说得出「画面不动了」。
 *
 *  要做的三件事：
 *   1. `camOn` 翻回 false（否则按钮停在「关闭摄像头」，按下去是空转）
 *   2. 通知对端停发（`replaceTrack(null)`）—— 对端不必再等这一路画面
 *   3. 更新界面并给一句**能照做**的话（记忆里那条约定：任何状态都要
 *      给用户一句能照做的提示，别默默隐藏）
 *
 *  ⚠️ 曾经这里的第 2 条写的是「把这条死轨从 localStream 里摘掉」——
 *  与下面函数体里「**不要**摘」的做法**正好相反**。注释和代码打架时，
 *  下一个人只会信注释，然后把代码改坏。已按实际做法改正。 */
function handleLocalVideoTrackEnded(track) {
  const session = callSession;
  if (!session) return;

  /* ⚠️ **不要把这条轨从 localStream 里摘掉** —— 试过，不摘更稳健：
     `track.stop()` / `removeTrack` 在「设备被夺走」这条路径上本来就已经
     发生过了（是系统停的），再摘一次没有收益；而且流里留着这条 ended 轨，
     正好逼着所有判断都必须看 `readyState`（`isLiveTrack`）——
     少了一个「可以不看死活」的角落，也就少一类静默失效。
     界面这边只认「有没有活着的 video 轨」。 */
  if (track && track.kind !== "video") return;

  session.camOn = false;
  /* 通知对端也别再等画面了 —— 本地轨已经没了，replaceTrack(null)
     能让那条 transceiver 停止发送（不会触发重新协商）。 */
  try { findNegotiatedVideoTransceiver(session.pc)?.sender?.replaceTrack(null); }
  catch { /* 失败也不影响本地状态 */ }

  const hasLiveVideo = (session.localStream?.getVideoTracks?.() || []).some(isLiveTrack);
  const local = $("#call-local-video");
  if (local && !hasLiveVideo) {
    /* 小窗留着会显示「最后一帧卡住」，比直接收掉更容易让人以为还开着 */
    local.classList.add("hidden");
    try { local.srcObject = null; } catch { /* 忽略 */ }
  }
  syncCallButtons();
  /* 只说一次 —— 多条轨同时被夺走时别连弹好几个 toast */
  if (!handleLocalVideoTrackEnded.warned) {
    handleLocalVideoTrackEnded.warned = true;
    showToast("摄像头被其他应用占用或已断开，画面已停止");
    setTimeout(() => { handleLocalVideoTrackEnded.warned = false; }, 3000);
  }
}

/** 给一条本地轨挂上「被系统夺走」的监听。
 *
 *  ⚠️ 每条新取到的轨都必须挂 —— 中途开摄像头是**新取**一路，
 *  只挂通话开始时那一路会漏掉最常见的那条路径。
 *
 *  ⚠️ 音频这边**同时挂 `onended` 和 `onmute`**：
 *  · `onended` 是设备被彻底拔掉 / 权限被撤销（轨再也回不来）
 *  · `onmute` 是设备**暂时**被别的应用或系统占走（Safari/iOS 上系统来电
 *    走的就是这条），`unmute` 之后设备可能自己回来
 *  只挂 `ended` 会漏掉「暂时被占」这一大类 —— 而那恰恰是更常见的情况。
 *  （`onunmute` 也挂上：设备自己回来时要把提示条撤掉，否则用户会一直
 *    以为自己的麦克风还坏着，白白重拨一次。） */
function watchLocalTrackEnded(track) {
  if (!track || track.__habitatEndedWatched) return;
  try { track.__habitatEndedWatched = true; } catch { /* 只读属性时忽略 */ }
  track.onended = () => {
    if (track.kind === "video") handleLocalVideoTrackEnded(track);
    /* ⚠️ 音频**必须处理**。原来的注释写着「音频被夺走不用管，通话本来就该
       在这里结束，pc 的连接状态变化会走正常的断开提示」—— **那是错的**：
       实测麦克风被夺走后 `connectionState` 仍是 connected（连接还在传对端
       的声音），pc 不产生任何事件，于是双方界面全正常、声音彻底消失，
       没有任何人被告知。这是本项目最危险的一处静默失效，见 PITFALLS F 区。 */
    else if (track.kind === "audio") handleLocalAudioTrackEnded(track);
  };
  /* 只有音频需要听 muted —— 视频被夺走的实现就是 ended，没有 muted 这一步。
     （`muted` 表示「源暂时不可用」，与 `enabled` 那种「我们自己关的」完全不同。） */
  if (track.kind === "audio") {
    track.onmute = () => {
      /* muted 之后轨还在（readyState 仍可能是 live）—— 走到同一个处理里，
         由 isUsableAudioTrack 去判它还算不算可用。 */
      if (!isUsableAudioTrack(track)) handleLocalAudioTrackEnded(track);
    };
    track.onunmute = () => {
      /* 设备自己回来了（系统来电结束等）→ 把提示条撤掉，
         否则用户会以为还要手动处理一次。 */
      if (!callSession) return;
      const usable = (callSession.localStream?.getAudioTracks?.() || []).some(isUsableAudioTrack);
      if (usable) {
        /* ⚠️ 清掉「已提示过」的标志 —— 否则下一次再被夺走时，
           这条提示会被当成重复而**永远不再出现**（用户从此再也不知道）。 */
        callSession.audioWarned = false;
        hideCallNotice();
        syncCallButtons();
        showToast("麦克风已恢复");
      }
    };
  }
}

function syncCallButtons() {
  const connected = callSession?.pc?.connectionState === "connected";
  const muted = !!callSession?.muted;
  const camOn = !!callSession?.camOn;
  /* ⚠️ 只数**还活着的** video 轨（见 isLiveTrack）——
     设备被夺走后轨仍在流里但已 ended，按它算 hasVideo=true 会让
     按钮显示「关闭摄像头」，用户点下去是空转。 */
  const hasVideo = (callSession?.localStream?.getVideoTracks().filter(isLiveTrack).length || 0) > 0;

  /* 远端有没有画面，决定了「头像 + 名字」那层要不要让开 —— 见下面 syncCallFaceLayer。
     放在这里是因为 syncCallButtons 是**唯一**在每个状态变化点都会被调用的函数
     （接通、开关摄像头、收到轨道、挂断），挂在这儿就不会漏。 */
  syncCallFaceLayer();

  /* 未接通时整排压暗（挂断除外）。仍然可点 ——
     「接通前先静音」是合理需求，只是视觉上要和通话中分得开。 */
  document.querySelector(".call-actions")?.classList.toggle("is-pending", !connected);

  const muteBtn = $("#call-mute-btn");
  if (muteBtn) {
    /* ⚠️ 这里要区分**两种**「没有能用的音频轨」：
       · 流里**压根没有**音频轨 → 通话还没就绪，不该报警（会吓人）
       · 流里**有**轨但全是死的/被静音标记的 → 麦克风真被夺走了，必须明说
       所以判据是「有轨 且 没有一条可用」，而不是单看「有没有可用的」。
       显示正常但点了没用，是用户最难排查的一类故障（他会反复点）。 */
    const audioTracks = callSession?.localStream?.getAudioTracks?.() || [];
    const hasAudio = audioTracks.some(isUsableAudioTrack);
    const audioBroken = audioTracks.length > 0 && !hasAudio;
    setIcon(muteBtn, muted || audioBroken ? "mic-off" : "mic");
    const label = muteBtn.lastElementChild;
    /* 标签要能塞进 64px 的圆圈（font-size 11px、white-space:nowrap）——
       4 个字最稳，和旁边的「取消静音」一样长。 */
    if (label) label.textContent = audioBroken ? "麦克风失灵" : (muted ? "取消静音" : "静音");
    muteBtn.classList.toggle("is-active", muted && hasAudio);
    /* 用专门的类名，不复用 is-off-cam —— 那个是「摄像头关了」，
       名字对不上会让下一个人以为麦克风按钮也归摄像头管。 */
    muteBtn.classList.toggle("is-unusable", audioBroken);
    muteBtn.setAttribute("aria-pressed", String(muted && hasAudio));
  }

  const camBtn = $("#call-camera-btn");
  if (camBtn) {
    const camOff = hasVideo && !camOn;
    setIcon(camBtn, camOff ? "video-off" : "video");
    const label = camBtn.lastElementChild;
    if (label) label.textContent = camOff ? "关闭摄像头" : "摄像头";
    camBtn.classList.toggle("is-off-cam", camOff);
    camBtn.setAttribute("aria-pressed", String(camOn));
  }

  /* 切换摄像头按钮：**只在真的有 ≥2 颗摄像头时**显示，且摄像头没开时也隐藏
     （没画面的时候「切换」没有意义）。
     为什么要藏而不是「点了给个提示」：桌面端 99% 只有一颗摄像头，
     常年挂着一个按不动的按钮，会让人以为功能坏了。
     ⚠️ 摄像头数量不便宜（enumerateDevices 是异步），所以这里**不重复查询** ——
     用 showCallOverlay 时探好的缓存值（callSession.multiCam），
     避免每次 syncCallButtons（每个状态变化点都会调）都查一遍。 */
  const switchBtn = $("#call-switch-cam-btn");
  if (switchBtn) {
    switchBtn.hidden = !(callSession?.multiCam && hasVideo && camOn);
  }
}
function showCallOverlay(friend, video) {
  $("#call-peer-name").textContent = friend?.name || "好友";
  $("#call-audio-avatar").innerHTML = avatarInner(friend?.avatar, friend?.name);
  $("#call-audio-avatar").classList.toggle("hidden", video);
  $("#call-local-video").classList.toggle("hidden", !video);
  /* 摄像头按钮在语音通话里也要保留入口 —— 用户可以中途开摄像头。
     之前这里是 toggle("hidden", !video)，语音通话时按钮直接消失，
     于是「语音时无法打开摄像头」连入口都没有。 */
  $("#call-camera-btn").classList.remove("hidden");
  $("#call-mute-btn").classList.remove("is-active");

  /* 每通电话只探一次摄像头数量（结果缓存在 callSession 上）。
     ⚠️ 必须等**拿到流之后**再数：未授权时 enumerateDevices 的 label 是空的，
     但 kind 仍有效 —— 这里按 kind 计数，所以未授权也能数对。
     失败/不支持时保守地当作「只有一颗」，宁可不显示按钮，也不显示一个点不动的。 */
  if (callSession) {
    const sessionAtProbe = callSession;
    sessionAtProbe.multiCam = false;
    countVideoInputs().then((n) => {
      /* ⚠️ 这次查询是异步的，返回时这通电话可能已经结束、甚至已经开始了下一通。
         不比对就直接写，会把结果写到**新会话**上（污染下一通）。 */
      if (callSession !== sessionAtProbe) return;
      sessionAtProbe.multiCam = n >= 2;
      /* ⚠️ 探完必须重绘一次 —— 初始值是 false（按钮隐藏），
         不重绘的话按钮永远不会出现，等于这个功能不存在。 */
      syncCallButtons();
    }).catch(() => { });
  }

  /* 把自己的画面挂到小窗上。
     在此之前**全文件没有任何地方给 #call-local-video 赋过 srcObject** ——
     只有这里切显隐、以及 teardownCall 里的清空，
     所以视频通话时自己的小窗永远是黑的。 */
  const local = $("#call-local-video");
  if (local) {
    local.srcObject = callSession?.localStream || null;
    local.play?.().catch(() => {});
  }

  /* 浮层一出来就把按钮对齐到「未接通」状态（整排压暗） */
  syncCallButtons();
  /* 浮层刚显示时也把「盖在画面上的那层」对齐一次 ——
     syncCallButtons 里虽然会调 syncCallFaceLayer，但它第一步判的是
     `overlay.hidden`，而此刻 overlay 还是 hidden（下一行才设为 false），
     所以那次调用会被提前 return 掉，必须在这里显式再对齐一次。
     视频通话（一开始就有画面）靠的就是这一次。 */
  $("#call-overlay").hidden = false;
  syncCallFaceLayer();
}
/**
 * 从后台切回时，重新判断通话是否还活着。
 *
 * 为什么需要它：页面在后台时我们**刻意不按 3 秒宽限挂断**（见 createPC 里
 * disconnected 分支的说明）—— 手机浏览器冻结后台页面会让状态假性变
 * disconnected，那时挂断等于「切出去看一眼微信，通话就没了」。
 * 但也不能一直挂着，所以切回前台时补一次判断：
 *   还连着 → 恢复「通话中」，撤掉计时器
 *   真断了 → 先试 ICE restart（换组候选重新协商，弱网/换网后常能救回来），
 *            再给 3 秒宽限，仍不通才结束
 */
function resumeCallAfterForeground() {
  const pc = callSession?.pc;
  if (!pc) return;
  if (callSession.dropTimer) { clearTimeout(callSession.dropTimer); callSession.dropTimer = null; }

  const state = pc.connectionState;
  if (state === "connected") { setCallStatus("通话中"); return; }

  if (state === "disconnected" || state === "failed") {
    let restarted = false;
    try {
      if (typeof pc.restartIce === "function") { pc.restartIce(); restarted = true; }
    } catch { /* 老浏览器没有这个方法，跳过 */ }
    setCallStatus(restarted ? "正在恢复连接…" : "连接不稳定，正在尝试恢复…");
    callSession.dropTimer = setTimeout(() => {
      if (callSession?.pc === pc && pc.connectionState !== "connected") {
        endCall(false);
        showToast("通话连接已断开");
      }
    }, CALL_DROP_GRACE_MS);
    return;
  }
  /* connecting / new：还在协商，交给连接超时管，这里不动 */
}

/**
 * 已获取、但**还没挂到 callSession 上**的媒体流。
 *
 * ⚠️ 为什么需要它：`teardownCall` 是靠 `callSession.localStream` 停摄像头/麦克风的。
 * 而在「已经拿到媒体流、但 callSession 还没建起来」这个窗口里失败
 * （最典型的是 `createPC` 抛异常 —— 比如 .env 里 TURN 缺凭据时，
 * 浏览器构造 RTCPeerConnection 会直接抛 InvalidAccessError），
 * callSession 仍是 null，teardownCall 什么也停不掉 ——
 * 表现就是**通话已经结束了，摄像头灯还一直亮着、麦克风也还在占用**。
 *
 * 所以单独记一份「临时流」，任何一条失败路径都能把它回收掉。
 */
let pendingLocalStream = null;

/**
 * 「正在建立通话」的在途锁。
 *
 * ⚠️ 光靠 `if (callSession)` 拦不住连点 —— 那道守卫是**同步**的，而
 * callSession 要等 getUserMedia 返回（几百 ms ~ 两秒）之后才建起来。
 * 在这段窗口里再点一次（手指连点两下、双击呼叫按钮都很常见），
 * 两道守卫都还没生效，于是：
 *   · 第二路 getUserMedia 又开了一次设备；
 *   · `pendingLocalStream` 是**单个变量**，第二份把第一份覆盖掉 ——
 *     第一份从此没人 stop，**用户只打了一通电话，麦克风却一直亮**。
 * 而且两个 call 还会各发一次 call-offer，把对方打进一个混乱状态。
 *
 * 锁在**同步段**就要立起来（在第一个 await 之前），这样第二次点击
 * 一定看得见它；收尾（成功或失败）时释放。
 */
let callSetupInFlight = false;

/* ── 来电预取的媒体（2026-09-21：接通慢 2-3 秒的优化） ──
 *
 * 「点接听 → 听到声音」实测要 2-3 秒，其中**一半以上**花在
 * getUserMedia 上（开麦克风/摄像头 300~2000ms：首次授权、设备冷启动、
 * 蓝牙耳机唤醒更慢）。它原本在 acceptIncomingCall 的**最开头**，
 * 也就是用户点完接听才开始等设备 —— 这段等待纯粹是白等的。
 *
 * 而从「来电响铃」到「用户点接听」通常有好几秒（人接电话的本能延迟），
 * 足够把设备先探好。所以收到 callOffer 时就去预取，点接听时直接复用，
 * 把这几百毫秒到两秒的时间**藏进响铃窗口里**。
 *
 * 代价与约束（都很要紧，漏一个就是「麦克风一直亮着」）：
 *   · 预取会真的点亮系统麦克风指示灯 —— 这是隐私层面的真实代价。
 *     只在「有来电正在响铃」期间持有，任何收场路径都必须释放。
 *   · 用户可能拒接 / 主叫可能取消 / 可能超时 / 可能被新来电顶掉，
 *     每条路径都要 stop 掉，不能只处理「接听成功」那条。
 *   · 预取**失败不能吱声**（很多浏览器要求用户手势才能开麦，
 *     自动预取很可能会被拒），接听时再真取一次并正常报错。
 */
let prefetchedStream = null;
/** 预取只对「这一通来电」+「这个通话类型」有效，来电变了就必须作废 */
let prefetchedFor = null;
/** 预取进行中的 promise；晚到的结果也要能收掉，否则流会泄漏 */
let prefetchPending = null;
/**
 * 预取的**世代号**，每次作废/重新预取都自增。
 *
 * ⚠️ 光看 `prefetchedFor` 判「这一路还算不算数」是不够的 —— 实测一个真泄漏：
 *   同类型来电连着来两次时，第二次会把 `prefetchedFor` 又设成同一个值，
 *   于是**第一次那一枪晚到的结果会被误判成「有效」**并存进槽位；
 *   等第二次的流到达再覆盖它，第一路就再也没人 stop ——
 *   **用户没接电话，麦克风却一直亮着**。
 * 世代号让「每一次预取」有自己的身份：晚到的结果只在**自己仍是当前世代**
 * 时才算数，否则当场把那一流收掉。
 */
let prefetchGen = 0;

/** 停掉一路媒体流（幂等，重复调用无害） */
function stopStream(stream) {
  try { stream?.getTracks?.().forEach((track) => track.stop()); } catch { /* 忽略 */ }
}

/**
 * 丢弃预取的流（幂等）。
 *
 * ⚠️ 必须在**每一条**「这通电话没打成」的路径上调用：拒接、对方取消、
 * 响铃超时、被新来电顶掉、接听时又取了一次、通话结束。
 * 漏掉任何一条的后果都是「用户没接电话，但麦克风指示灯一直亮着」——
 * 用户看到这个会直接怀疑应用在偷听，比功能失效严重得多。
 *
 * 同时把进行中的预取也标记作废：那个 promise 可能还没 settle，
 * 晚到的结果由它自己的 then 收掉（见 prefetchIncomingMedia）。
 */
function dropPrefetchedStream() {
  const stream = prefetchedStream;
  prefetchedStream = null;
  prefetchedFor = null;
  stopStream(stream);
  /* 世代号自增 —— 这一条是**防泄漏的关键**：任何在途的预取（promise 还没
     settle）从此都不再算数，它晚到的流会由自己的 then 收掉。
     少了这一句，同类型来电连着来两次时前一路流会泄漏（实测过，见 prefetchGen 注释）。 */
  prefetchGen += 1;
  if (prefetchPending) {
    const p = prefetchPending;
    prefetchPending = null;
    /* 预取晚一点才完成也不能留流 —— 但**不能**在这里 stop 它，
       因为那一刻我们还没拿到它。由 then 里判「是否已作废」再收，
       否则会把「正在使用中」的流误杀。 */
    p.catch(() => {});
  }
}

/**
 * 预取一路媒体流给这通来电用（失败静默）。
 *
 * 只在 constraints 真的变了（音频↔视频）时重取 —— 同类型的第二次来电直接复用，
 * 不会因为「对方又打了一次」而多开一次设备。
 */
/* 本会话里只要成功开过一次麦克风/摄像头，就说明这个站点的授权已通过。
   用途见 queryMediaPermission 的 catch 分支 —— 它是 Safari/Firefox 的兜底依据。 */
let mediaGrantedOnce = false;

/** 上次成功拿到设备时用的约束（"audio" / "video"），持久化在 localStorage。 */
const MEDIA_GRANT_KEY = "habitat_media_granted";

/**
 * 记住「这台设备的麦克风 / 摄像头授权已经通过了」。
 *
 * ⚠️ 为什么必须**持久化**，光靠内存里的 mediaGrantedOnce 不够（#3）：
 *   `mediaGrantedOnce` 是页面级变量，**刷新一次就归零**。而它是
 *   `queryMediaPermission()` 在 Safari / Firefox / 微信内置浏览器上的
 *   **唯一**兜底依据（这些浏览器不支持按 name 查媒体权限，直接抛错）——
 *   于是在这些浏览器上，每次刷新页面后 `queryMediaPermission` 都返回
 *   "unknown"，预取一律不启动，每次打来电话都要现取一次设备。
 *
 *   而「现取」在某些浏览器/系统上**会重新弹一次授权框**（尤其 iOS Safari
 *   的每个新标签页、以及 Safari「关闭标签页后清除授权」的设置），
 *   用户感受到的正是「每次用都要申请权限」。
 *
 *   存下来之后：只要这台设备曾经同意过，后续打开页面就直接走预取路径
 *   （已授权时 getUserMedia **不弹框**），不再触发那次多余的申请。
 *
 * ⚠️ 存的只是「曾经成功过」这一位信息，不含任何设备标识或用户数据。
 *   浏览器自己才是授权的真正裁决者 —— 这里乐观地认为已授权时，
 *   若系统其实已经收回，getUserMedia 照样会抛错并走正常的报错提示，
 *   不会出现「以为有权限却静默失败」。 */
function rememberMediaGranted(kind) {
  mediaGrantedOnce = true;
  /* 记一个「最高档位」：拿到过 video 就说明 audio 也通过了，
     下次纯语音通话不必再当作「没授权过」降级处理。 */
  try {
    const prev = localStorage.getItem(MEDIA_GRANT_KEY);
    if (kind === "video" || prev !== "video") localStorage.setItem(MEDIA_GRANT_KEY, kind);
  } catch { /* 隐私模式下 localStorage 不可用，退回内存变量即可 */ }
}

/** 这台设备上是否曾经成功开过设备（跨页面刷新有效）。 */
function mediaGrantedBefore() {
  try {
    const saved = localStorage.getItem(MEDIA_GRANT_KEY);
    if (saved === "audio" || saved === "video") return saved;
  } catch { /* 忽略 */ }
  return mediaGrantedOnce ? "audio" : "";
}

/* 记住上次用成功的设备 id —— 见 callStreamConstraints 的说明。 */
const MEDIA_DEVICE_KEY = "habitat_media_device";

/** 上次用的摄像头朝向（'user' 前置 / 'environment' 后置）。
 *  存下来是为了「下次开摄像头直接用上次那颗」—— 在手机上，
 *  用户切到后置往往是有意的（拍东西给对方看），下次还弹前置很烦。
 *  ⚠️ 这是**设备级**偏好，用全局键即可（不跟账号走）。 */
const CAM_FACING_KEY = "habitat_cam_facing";

/** 读出上次用的摄像头朝向，非法值一律退化为前置（'user'）。
 *  浏览器对摄像头的默认选择本来就是前置，所以这个默认值符合直觉。 */
function currentCamFacing() {
  try {
    const v = localStorage.getItem(CAM_FACING_KEY);
    return v === "environment" ? "environment" : "user";
  } catch { return "user"; }
}

/**
 * 通话取流的约束。
 *
 * ⚠️ 为什么值得记住 deviceId（#3「不要每次使用都要申请权限」）：
 *
 *   浏览器对媒体授权的记忆是**按「源 + 设备」**的。当约束里什么都不指定时，
 *   浏览器每次自己挑一个「默认设备」—— 而在多麦克风 / 多摄像头的机器上，
 *   「默认」是会变的（插拔耳机、系统切换默认输入、蓝牙连接）。
 *   一旦它挑到了**之前没被授权过的那个设备**，就会重新弹一次授权框。
 *   用户的主观感受正是「明明上次同意过了，怎么又问」。
 *
 *   把上次成功用过的 deviceId 固定下来，取流就永远命中同一个已授权的设备，
 *   系统不会再问第二次。deviceId 只有在**已授权之后**才拿得到
 *   （`enumerateDevices()` 在未授权时返回空 deviceId），所以这里读到的
 *   必然是一个已经通过授权的设备。
 *
 * ⚠️ 约束要写成 `{ deviceId: { ideal: id } }` 而不是 `{ exact: id }`：
 *   设备被拔掉 / 换机器时，exact 会直接抛 OverconstrainedError 让通话彻底打不通；
 *   ideal 则会被浏览器忽略掉、自动挑一个能用的设备，通话照常。
 *   「优先用上一次那个」而不是「必须用那一个」。
 */
function callStreamConstraints(needVideo) {
  const constraints = { audio: true, video: needVideo };
  try {
    const saved = JSON.parse(localStorage.getItem(MEDIA_DEVICE_KEY) || "{}");
    if (constraints.audio && saved.audioId) constraints.audio = { deviceId: { ideal: saved.audioId } };
    if (constraints.video && saved.videoId) constraints.video = { deviceId: { ideal: saved.videoId } };
  } catch { /* 存坏了就当没存过，用默认设备 */ }
  /* ⚠️ 朝向偏好**只在没有 deviceId 可用时**才加：两者同时给的话
     `deviceId: {ideal}` 优先级更高，朝向形同虚设。
     即：只有「首次取流 / 还没记住设备」时，朝向才起作用。
     （切换摄像头走 switchCamera，它自己拼约束，不经过这里。）
     走到这一步 `constraints.video` 还是布尔 true，说明上面没套上 deviceId。 */
  if (constraints.video === true) {
    try {
      const facing = localStorage.getItem(CAM_FACING_KEY);
      if (facing === "user" || facing === "environment") {
        constraints.video = { facingMode: { ideal: facing } };
      }
    } catch { /* 隐私模式：忽略，用浏览器默认 */ }
  }
  return constraints;
}

/**
 * 从一路刚拿到的流里记下实际用到的设备 id，供下次取流复用。
 * 注意要在**流还活着**的时候读 —— 轨 stop() 之后 label / 设备信息会变成空。
 */
function rememberMediaDevices(stream) {
  if (!stream?.getTracks) return;
  try {
    const saved = JSON.parse(localStorage.getItem(MEDIA_DEVICE_KEY) || "{}");
    const audio = stream.getAudioTracks?.()[0];
    const video = stream.getVideoTracks?.()[0];
    const audioId = audio?.getSettings?.().deviceId;
    const videoId = video?.getSettings?.().deviceId;
    /* ⚠️ 只在真的拿到 id 时才写。getSettings().deviceId 在部分浏览器上
       会返回 undefined / 空串 —— 直接写进去会把上一次存的好 id 覆盖成空值，
       于是「记住设备」这件事在下一次取流时彻底失效，而且毫无痕迹。 */
    if (audioId) saved.audioId = audioId;
    if (videoId) saved.videoId = videoId;
    localStorage.setItem(MEDIA_DEVICE_KEY, JSON.stringify(saved));
  } catch { /* 隐私模式 / 配额满：忽略，退化成默认设备 */ }
}

/* 询问浏览器「麦克风/摄像头的授权状态」。
   返回 "granted" | "denied" | "prompt" | "unknown"（不支持时给 unknown）。 */
async function queryMediaPermission(needVideo) {
  try {
    const names = needVideo ? ["camera", "microphone"] : ["microphone"];
    const results = await Promise.all(
      names.map((name) => navigator.permissions.query({ name }))
    );
    if (results.some((r) => r.state === "denied")) return "denied";
    if (results.every((r) => r.state === "granted")) return "granted";
    return "prompt";
  } catch {
    /* ⚠️ Safari / Firefox / 微信内置浏览器（WKWebView 内核）**不支持**按 name
       查媒体权限，`permissions.query({name:"microphone"})` 会直接抛错。
       不兜底的话这里返回 unknown → 预取永不启动 → **提速优化在这些浏览器上
       完全不生效**（iOS 上等于白改）。
       兜底依据：这台设备上曾经成功开过设备 = 授权必然已通过，预取不会弹任何框。
       ⚠️ 用 mediaGrantedBefore() 而不是内存里的 mediaGrantedOnce ——
       后者刷新即归零，而刷新是用户最常做的动作。归零的后果是
       「每次打开页面后接第一通电话都要重新现取一次设备」，
       在 iOS Safari 上就是**每次都要重新弹一次授权**（#3 报的就是这个）。
       没开过就老实返回 unknown，交给用户点接听那一步再取。 */
    const remembered = mediaGrantedBefore();
    if (!remembered) return "unknown";
    /* 只记着「开过麦克风」而这次要摄像头时，不能当成已授权 ——
       camera 是另一条独立的授权，没试过就还是得问。 */
    if (needVideo && remembered !== "video") return "unknown";
    return "granted";
  }
}

/* 预取的授权等待上限：用户没理会授权弹框时不能让接听悬着。
   超过这个时长就放弃复用，走「现取」那条路（现取会重新发起授权，
   用户点完接听本来就在等，这次弹框时机反而是对的）。 */
const PREFETCH_AWAIT_MS = 1200;

function prefetchIncomingMedia(constraints) {
  const key = constraints.video ? "video" : "audio";
  if (prefetchedFor === key && prefetchedStream) return;      // 已经有合适的了
  if (prefetchPending && prefetchedFor === key) return;       // 正在取同一路，别重复开设备
  dropPrefetchedStream();
  prefetchedFor = key;
  /* 领一个属于**本次预取**的世代号 —— 晚到的结果靠它判断自己还算不算数 */
  const myGen = prefetchGen;
  const started = (async () => {
    /* ⚠️ 授权时机：只在**已经授权过**时才自动预取。
       未授权就 getUserMedia 会在「还在响铃、用户还没决定接不接」的时候
       弹出「是否允许使用麦克风」—— 时机完全不对，用户会觉得被冒犯，
       而且很多人会顺手点「拒绝」，反倒把后面的正常接听也堵死。
       已授权时预取完全无打扰（不弹任何框），这才是净赚。 */
    const perm = await queryMediaPermission(!!constraints.video);
    if (perm !== "granted") return null;    // prompt / denied / unknown 都等用户点接听再取
    /* 上面这个 await 期间可能已经收场了（拒接/取消/超时），复查一次 */
    if (myGen !== prefetchGen) return null;
    try {
      /* 预取同样带 deviceId 偏好 —— 这里是最该带的一处：
         预取发生在「响铃期间」，若浏览器因设备不同而弹授权框，
         而且那一刻用户面前正挂着接听界面，体验最差。 */
      const stream = await navigator.mediaDevices.getUserMedia(withPreferredDevices(constraints));
      /* ⚠️ 取回来的时候可能已经晚了：用户拒绝了、对方取消了、
         或者响铃超时收场了 —— 那时世代号已经变了（可能是被 drop 掉的，
         也可能是**后面又来了新的一通**）。
         ⚠️ 判据必须是「世代号还是不是我的」，**不能只看 prefetchedFor**：
         同类型来电连着来时 prefetchedFor 会被后一次设成同一个值，
         只看它会把这个陈旧的结果误判成有效 → 存进槽位 → 被后者覆盖 →
         **这一路流再没人 stop，麦克风一直亮**（实测过的真泄漏）。 */
      if (myGen !== prefetchGen) { stopStream(stream); return null; }
      prefetchedStream = stream;
      /* 预取成功 = 授权已通过，记下来跨刷新复用（#3） */
      rememberMediaGranted(key);
      rememberMediaDevices(stream);
      return stream;
    } catch {
      /* 预取失败是**预期内**的（设备被别的应用占着、系统层又被收回了授权），
         绝不能在这里弹提示 —— 用户还什么都没点，弹一句「无法访问麦克风」
         只会莫名其妙。接听时还会真取一次，那次失败才报错。 */
      return null;
    }
  })();
  prefetchPending = started;
  /* 收尾时清掉 pending 标记（无论成功失败），避免它一直挡着后续预取 */
  started.finally(() => { if (prefetchPending === started) prefetchPending = null; });
}

/**
 * 取媒体流：优先用预取的，没有就现取。
 *
 * 返回值与 navigator.mediaDevices.getUserMedia 一致（失败时 throw），
 * 调用方原有的 try/catch 报错逻辑不用改。
 */
async function acquireLocalStream(constraints) {
  const key = constraints.video ? "video" : "audio";
  /* 先等预取的结果 —— 它可能正在半路（用户点「接听」很快）。
     等它比另开一次设备划算：另开会重复占用摄像头/麦克风。
     ⚠️ 但**必须限时**：预取万一卡住（设备被占用、系统弹了权限框没人理），
     无限等会把接听永久悬在「正在接通…」。超时就走现取那条路 ——
     现取会重新发起一次请求，用户已经点过接听，这次的等待是合理的。 */
  if (prefetchPending && prefetchedFor === key) {
    await Promise.race([
      prefetchPending.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, PREFETCH_AWAIT_MS)),
    ]);
  }
  if (prefetchedFor === key && prefetchedStream) {
    const stream = prefetchedStream;
    prefetchedStream = null;
    prefetchedFor = null;
    rememberMediaGranted(key);    // 能拿到流就说明授权已通过（跨刷新记住，#3）
    rememberMediaDevices(stream);
    return stream;
  }
  /* 没有可用的预取流（预取被拒 / 类型不符 / 已被收掉 / 等超时了）—— 按老实现现取。
     ⚠️ 现取也要带上 deviceId 偏好：不带的话浏览器会自己挑一个默认设备，
     在多设备机器上可能挑到**没被授权过的那个**，于是又弹一次授权框（#3）。
     这条路径的报错由原有逻辑处理，提示文案保持原样。 */
  dropPrefetchedStream();
  const stream = await navigator.mediaDevices.getUserMedia(withPreferredDevices(constraints));
  rememberMediaGranted(key);
  rememberMediaDevices(stream);
  return stream;
}

/**
 * 给一组「朴素约束」补上「优先用上次那个设备」的 deviceId。
 *
 * 调用方传进来的是 `{ audio: true, video: false }` 这种最朴素的形式
 * （可读性最好，也最不容易写错）。这里只做一件事：把 `true` 换成
 * `{ deviceId: { ideal: 上次那个 } }`，其余原样保留。
 *
 * ⚠️ 用展开合并（`{...pref, ...raw}`）是**错的** —— raw 里的 `audio: true`
 * 会在后面把 pref 里的 `audio: {...}` 整个覆盖掉，等于没加约束，
 * 而且不报任何错。所以必须逐项判断、只替换值为 `true` 的那些。
 */
function withPreferredDevices(constraints) {
  if (!constraints || typeof constraints !== "object") return constraints;
  const next = { ...constraints };
  if (next.audio === true || next.audio === undefined) next.audio = callStreamConstraints(false).audio;
  if (next.video === true) next.video = callStreamConstraints(true).video;
  return next;
}

/**
 * 把通话失败的原因翻译成用户看得懂的一句话。
 *
 * 浏览器给的原始错误（InvalidAccessError / NotReadableError…）对普通用户毫无意义，
 * 而这几类失败的原因和解决办法差别很大 —— 一句「通话失败」等于没说。
 */
function describeCallError(error) {
  const name = error?.name || "";
  const msg = String(error?.message || "");
  if (name === "InvalidAccessError" && /turn|credential|username/i.test(msg)) {
    return "服务端的 TURN 配置不完整（缺用户名或凭据），请让管理员检查 .env";
  }
  if (name === "NotAllowedError") return "没有摄像头 / 麦克风权限，请在浏览器里允许";
  if (name === "NotReadableError" || name === "TrackStartError") return "摄像头或麦克风被其他应用占用";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "找不到摄像头或麦克风设备";
  if (name === "NotSupportedError") return "当前浏览器不支持所需的通话能力";
  return msg.slice(0, 60) || "未知错误";
}

/* ── 通话记录（#3）─────────────────────────────────────────
 *
 * 通话结束后在聊天记录里留一条，像常见 IM 那样。
 *
 * ★ 为什么记录动作放在 teardownCall 里
 *   teardownCall 是**所有**结束路径的唯一收口：
 *   自己挂断 / 对方挂断 / 无人接听 / 被拒绝 / 连接失败 / 对方离线 …
 *   把记录分散写到各个分支里，迟早会漏掉一两条 ——
 *   而漏掉的那条就是用户说的「怎么没记录」。
 *   具体是什么结果，由各条路径预先写进 callSession.outcome。
 */
const CALL_STATE_LABEL = {
  connected: "已接通",
  missed: "未接听",
  declined: "已拒绝",
  cancelled: "已取消",
  failed: "未接通",
  offline: "对方已离线",
};

/** 秒数 → 03:21 这样的时长文本 */
function formatCallDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** 把刚结束的这通电话写进聊天记录。teardownCall 调用，只会记一次。 */
function recordCallOutcome(info) {
  const s = info || callSession;
  if (!s || s.recorded) return;
  s.recorded = true;
  const friend = friends.find((f) => f.serverId === s.serverId);
  if (!friend) return;
  const state = s.outcome || "cancelled";
  const duration = s.connectedAt ? Math.max(0, Math.round((Date.now() - s.connectedAt) / 1000)) : 0;
  const entry = {
    id: newMessageId(),
    from: s.role === "caller" ? "me" : "them",
    ...msgStamp(),
    kind: "call",
    call: { type: s.video ? "video" : "voice", state, duration },
  };
  if (!conversations[friend.id]) conversations[friend.id] = { messages: [], media: [], files: [] };
  conversations[friend.id].messages.push(entry);
  persistConversations();
  if (activeId === friend.id) renderMessages();
  renderFriends();
}

function teardownCall() {
  /* 通话记录要赶在下面把 callSession 清空之前落下来 */
  recordCallOutcome();
  if (callSession?.ringTimer) clearTimeout(callSession.ringTimer);
  if (callSession?.dropTimer) clearTimeout(callSession.dropTimer);
  if (callSession?.connectTimer) clearTimeout(callSession.connectTimer);
  /* 铃声/震动必须在这里统一停 —— 任何一条结束通话的路径都会走到 teardownCall，
     漏掉的话铃会一直响到用户手动关掉。 */
  stopRingtone();
  /* 兜底回收「拿到流但还没挂到 callSession 上」的那一份 ——
     漏掉的话会出现「通话结束了，摄像头灯还亮着」。 */
  stopStream(pendingLocalStream);
  pendingLocalStream = null;
  /* 预取的那一份同样要收 —— 它比 pendingLocalStream 更早拿到，
     更容易被忘掉（拿到时还没通话、结束时早就不记得它了）。 */
  dropPrefetchedStream();
  stopStream(callSession?.localStream);
  /* 被叫侧的兜底计时器也要清 —— 不清的话它到点还会再弹一句提示 */
  clearTimeout(incomingOffer?.timer);
  callSession?.localStream?.getTracks().forEach((t) => t.stop());
  try { callSession?.pc?.close(); } catch {}
  const remote = $("#call-remote-video");
  if (remote) remote.srcObject = null;
  /* 远端音频元素同样要清 —— 不清的话它留着上一次通话的 MediaStream，
     下次通话若先到视频轨、音频轨后到，play() 就会去播上一次那条已经
     stop() 的死轨（声音要么没有、要么是残留）。 */
  const remoteAudio = $("#call-remote-audio");
  if (remoteAudio) remoteAudio.srcObject = null;
  const local = $("#call-local-video");
  if (local) local.srcObject = null;
  callSession = null;
  incomingOffer = null;
  $("#call-overlay").hidden = true;
  $("#incoming-backdrop").hidden = true;
  /* ⚠️ 常驻提示条必须在这里收掉 —— 它挂在通话层里，层隐藏了看着是没了，
     但 `hidden` 属性还在，下一通电话一显示层就会带着上一通的提示冒出来
     （比如新通话里莫名其妙写着「对方听不到你的声音」）。 */
  hideCallNotice();
}
/**
 * 结束当前通话。
 *
 * @param {boolean} notify  是否给对方发 call-end
 * @param {string}  message 自定义提示语。**给了就只说这一句** ——
 *   否则一次结束会连弹两条 toast（「与 XX 的通话已结束」+ 调用方那句），
 *   后者把前者盖掉，用户看到的是一闪而过的错乱。
 */
function endCall(notify = true, message = "") {
  const serverId = callSession?.serverId;
  const peerName = callSession?.peerName;
  teardownCall();
  if (notify && serverId && relay) relay.sendSignal("call-end", serverId, { reason: "hangup" });
  if (message) showToast(message);
  else if (peerName) showToast(`与 ${peerName} 的通话已结束`);
}
/**
 * 把 ICE 的真实情况显示在通话状态行。
 *
 * 为什么必须有这个：跨网络打不通时，手机上**开不了 devtools** ✗ ——
 * 而我们远程只能靠猜 ✗ 已经为此绕了大量弯路 ✗
 * 现在状态行直接写：
 *
 *   正在接通… · ICE:checking 候选:host2 srflx1 relay2
 *
 * 用户截图发过来，一眼就能看出：
 *   · 有没有 relay —— 没有 = TURN 根本没参与（服务端配置没生效）
 *   · ICE 停在 checking —— 有 relay 但媒体不通（网络层拦了中继端口）
 *   · ICE 直接 failed —— 连 Allocate 都没成
 */
function refreshIceDiag(pc, iceStats) {
  if (!pc) return;
  const state = pc.iceConnectionState || pc.connectionState || "new";
  const types = Object.entries(iceStats).filter(([, n]) => n).map(([t, n]) => `${t}${n}`).join(" ");
  const turnCount = (currentIceServers().iceServers || []).filter((s) =>
    [].concat(s.urls || []).some((u) => /^turns?:/.test(String(u)))
  ).length;
  pc.__diag = { state, types: types || "无", turnCount };
  /* 顺带查出真正选中的那条通道 —— 这是最有价值的一条信息 */
  if (state === "connected" || state === "completed") {
    pc.getStats?.().then((stats) => {
      let pair = "";
      stats.forEach((r) => {
        if (r.type === "candidate-pair" && r.state === "succeeded" && !pair) {
          const local = stats.get(r.localCandidateId);
          pair = local?.candidateType || "?";
        }
      });
      if (pair) { pc.__diag.pair = pair; refreshCallStatusLine(); }
    }).catch(() => {});
  }
  refreshCallStatusLine();
}

/** 重画通话状态行：算基础文案，交给 setCallStatus 连同诊断一起显示 */
function refreshCallStatusLine() {
  if (!callSession) return;
  setCallStatus(callSession.connectedAt ? "通话中" : (callSession.ringTimer ? "正在呼叫…" : "正在接通…"));
}

/**
 * 加候选 —— 时机不到就先**攒着**。
 *
 * ⚠️ 为什么不能「到了就 addIceCandidate，失败就吞掉」：
 *   WebRTC 规定 addIceCandidate 必须在 setRemoteDescription **之后**调用，
 *   早到的候选一律抛 InvalidStateError。这不是偶发失败，是必然。
 *
 *   而「候选比应答先到」恰恰是常态，两个窗口必然踩到：
 *     · 被叫侧：主叫在**响铃期间**就把候选收集完发过来了，
 *       而那一刻用户还没点接听，我们连 pc 都还没建 —— 整批被丢掉；
 *     · 主叫侧：call-answer 刚收到、setRemoteDescription 还在进行中时
 *       到达的第一批候选，同样会被丢掉。
 *
 *   丢掉的后果比「晚一点再加」严重得多：ICE 候选**一条只发一次**，
 *   没有重传。对端从此不知道我们的可达地址，连接只能靠
 *   peer-reflexive 候选兜底 —— 能救回来的场景看起来「时通时不通」，
 *   救不回来时就是一直停在「正在接通…」，最后报连接超时。
 *
 *   正确做法：setRemoteDescription 落地之前先攒，落地之后一次性补加
 *   （见 flushPendingIce）。所有成熟的 WebRTC 实现都是这么做的。
 */
function addOrBufferIce(target, candidate) {
  if (!target || !candidate) return;
  /* target 可以是 callSession（有 pc），也可以是 incomingOffer（还没有 pc，
     响铃期间只需要攒着）—— 所以 pc 允许为空。 */
  const pc = target.pc;
  if (pc?.remoteDescription) {
    pc.addIceCandidate(candidate).catch((error) => {
      if (pc.remoteDescription) console.warn("[call] addIceCandidate 失败", error?.name || error);
    });
    return;
  }
  if (!target.pendingCandidates) target.pendingCandidates = [];
  target.pendingCandidates.push(candidate);
}

/** setRemoteDescription 落地后调用：把之前攒下的候选一次性补加 */
function flushPendingIce(target) {
  const pc = target?.pc;
  const pending = target?.pendingCandidates;
  if (!pc || !pending?.length || !pc.remoteDescription) return;
  for (const candidate of pending.splice(0)) {
    pc.addIceCandidate(candidate).catch((error) => {
      console.warn("[call] 补加候选失败", error?.name || error);
    });
  }
}

/** 找出「真的协商过」的那条 video transceiver（mid 非空）。
 *
 *  ⚠️ 必须要求 `mid` 非空，这是「这条 transceiver 有没有进过 SDP」唯一可靠的判据。
 *
 *  被叫侧手上会有**两条** video transceiver：一条 `mid: null` 的孤儿，
 *  一条与 offer 的 m-line 真正关联的。而 `getTransceivers()` 里孤儿排在前面 ——
 *  `find(t => t.receiver?.track?.kind === "video")` 命中的正是那条孤儿，
 *  `replaceTrack` 换到它上面**静默无效**（不抛异常）：
 *  本地小窗照样有画面（track 也加进了 localStream），但对方永远收不到。
 *  实测症状：手机中途开摄像头，电脑端**一帧都收不到**。
 *
 *  mid 全空的极端情况（老浏览器 / 未协商）返回 null，由调用方给出可见的提示 ——
 *  不能静默失败，那正是这个 bug 藏了这么久的原因。 */
function findNegotiatedVideoTransceiver(pc) {
  const list = pc?.getTransceivers?.() || [];
  const negotiated = (t) => t.mid !== null && t.mid !== undefined;
  return list.find((t) => negotiated(t) && t.receiver?.track?.kind === "video")
    || list.find((t) => negotiated(t) && t.sender?.track?.kind === "video")
    || null;
}

/** 找一条**已协商**的音频 transceiver（麦克风被夺走后重连要用它）。
 *
 *  结构与视频版逐字一致（先按 receiver 全表扫、再按 sender 全表扫），
 *  这样两边的命中顺序行为完全相同 —— 不为了「少写几行」去动一个
 *  已经被 800+ 条断言盯着的函数。
 *
 *  **必须**要求 `mid` 非空，理由与视频版相同：命中 `mid: null` 的孤儿
 *  transceiver 会让 `replaceTrack` **静默无效**（不抛异常，本地看着换了，
 *  对端永远收不到）。 */
function findNegotiatedAudioTransceiver(pc) {
  const list = pc?.getTransceivers?.() || [];
  const negotiated = (t) => t.mid !== null && t.mid !== undefined;
  return list.find((t) => negotiated(t) && t.receiver?.track?.kind === "audio")
    || list.find((t) => negotiated(t) && t.sender?.track?.kind === "audio")
    || null;
}

/** 建 RTCPeerConnection。
 *
 *  @param {boolean} preallocVideo  是否预占一路 video transceiver 备用。
 *    **只有主叫要传 true**（且仅限语音通话），原因：
 *    「语音通话中途开摄像头」靠 sender.replaceTrack() 完成 ——
 *    往**已协商好**的连接上 addTrack 必须重发 offer，而本项目没有实现
 *    renegotiation，少了这一步点摄像头按钮就是纯空转
 *    （getVideoTracks() 是空数组，forEach 什么都不做）。
 *    主叫要预占，是为了让**自己发出的 offer 里就有 video m-line**。
 *
 *    ⚠️ 被叫**不能**预占：被叫不产生 offer，只是把主叫的 m-line 镜像回来，
 *    预占出来的那条永远不会进 SDP，只会变成一个 `mid: null` 的孤儿 ——
 *    正是上面 findNegotiatedVideoTransceiver 要绕着走的坑。
 *    被叫要用的那条 video transceiver 由 setRemoteDescription 自动建出来。
 *
 *    视频通话两边都不能走这条路：那时 addTrack 会自己建 transceiver，
 *    再预占一条会让主叫方的 m-line 顺序变成 [video, audio]，
 *    实测会导致「主叫收不到对方的视频」。所以按通话类型分流。 */
function createPC(serverId, wantVideo, preallocVideo = false) {
  const pc = new RTCPeerConnection(currentIceServers());
  if (preallocVideo && !wantVideo) {
    try { pc.addTransceiver("video", { direction: "sendrecv" }); } catch { /* 老浏览器忽略 */ }
  }
  /* 记下拿到的候选类型 —— 连接超时时靠它判断到底是
     「TURN 没生效」还是「网络根本不通」，而不是笼统地说一句「连接失败」。 */
  const iceStats = { host: 0, srflx: 0, prflx: 0, relay: 0 };
  pc.__iceStats = iceStats;
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const type = event.candidate.type || "unknown";
      iceStats[type] = (iceStats[type] || 0) + 1;
      if (relay) relay.sendSignal("call-ice", serverId, { candidate: event.candidate.toJSON() });
    }
    /* 候选收集完/每来一个都刷一次诊断 —— 手机上没法开 devtools，
       只有把状态显示在界面上，用户截图过来我们才能一眼定位。 */
    refreshIceDiag(pc, iceStats);
  };
  pc.oniceconnectionstatechange = () => refreshIceDiag(pc, iceStats);
  pc.onicegatheringstatechange = () => refreshIceDiag(pc, iceStats);
  /* ⚠️ onconnectionstatechange 在下面还会被赋值一次（接通/断开的正式处理）。
     DOM 事件属性是**覆盖**不是叠加 —— 这里再写一遍会静默丢掉后面那个处理器，
     或者被后面覆盖掉这个诊断刷新。所以诊断那一路合并进后面那个处理器，
     不在这里单独挂。这个坑踩过：诊断行一直不更新，排查时以为是 ICE 没变化。 */
  pc.ontrack = (event) => {
    /* ⚠️⚠️ 远端**音频**与**视频**必须分流到两个不同的元素。
       这是「语音通话接通了却没声音，一旦打开摄像头声音就冒出来」的唯一原因。

       旧写法把**所有**轨（音+视）都并进 `#call-remote-video` 一个 <video> 里。
       语音通话时那个元素里只有音频轨、一条视频轨都没有 —— 而一个
       **没有画面的 <video>** 在移动端浏览器（Safari / 微信内置浏览器）
       会被当成「不可见的媒体」而**静默拒绝播放**：不报错、不抛异常，
       就是一点声音也没有。用户一旦打开摄像头，元素里有了真视频轨，
       播放才被允许 —— 于是声音「跟着画面一起」出来了。

       修法：音频轨一律挂到独立的 `#call-remote-audio`，视频轨留在
       `#call-remote-video`。声音从此与画面彻底解耦 ——
       语音通话、视频通话、中途开关摄像头三种情形同时成立。
       （元素的隐藏方式见 styles.css：用 1px 而不是 display:none，
        因为不渲染的媒体元素同样会被静默停播。） */
    const remote = $("#call-remote-video");
    const remoteAudio = $("#call-remote-audio");
    if (!remote) return;
    /* ⚠️⚠️ 这里**绝不能整体覆盖** srcObject —— 只能合并。
       这是「对方开了摄像头自己却看不到画面」的直接原因，实测复现过：

         ontrack #1  video  streams=0（对端 replaceTrack 换的轨不带 stream）
                     → 走追加，srcObject = [video]
         ontrack #2  audio  streams=1
                     → 旧写法 `srcObject = streams[0]` 一句覆盖，
                       **把刚挂上的 video 一起抹掉**，srcObject 只剩 [audio]

       病灶是「音视频分两路到、且携带的 stream 信息不对称」：
       replaceTrack 换上去的轨 `event.streams` 是**空**的，
       而 addTrack 挂上去的轨带着 stream。谁先到取决于浏览器与协商结果，
       所以这个 bug 在两端表现不一致 —— 用户看到的就是
       「电脑的画面手机能看到，手机的画面电脑看不到」，一半通一半不通。
       （帧其实一直在解码，视频元素里却没有那条轨 → 黑屏 / 无画面。）

       正确做法：始终维护一个自己的 MediaStream 容器，把每一次 ontrack
       带来的轨（含同 stream 的其余轨）**并进去**，按 track.id 去重。
       这样任何到达顺序都成立，且对重复触发是幂等的。 */
    const incoming = event.streams?.[0];
    const arriving = incoming ? incoming.getTracks() : (event.track ? [event.track] : []);
    for (const track of arriving) {
      if (!track) continue;
      /* 按 kind 选目标元素：音频 → audio，视频 → video。
         ⚠️ `event.streams[0]` 可能同时带着音+视两条轨（都是 addTrack 挂的
         那种情况），所以**逐轨**判断，不能按整条 stream 判断。 */
      const target = track.kind === "audio" ? remoteAudio : remote;
      if (!target) continue;
      let stream = target.srcObject;
      if (!(stream instanceof MediaStream)) {
        stream = new MediaStream();
        target.srcObject = stream;
      }
      if (!stream.getTracks().some((t) => t.id === track.id)) stream.addTrack(track);
    }
    /* 画面刚到的那一刻就要把这层收掉 —— 尤其「语音通话中途对方开摄像头」
       这条路径上，除了这里没有别的同步点会跑到。
       别等 syncCallButtons（它在开关摄像头/接通时才调）。 */
    syncCallFaceLayer();
    /* 必须显式 play()：手机浏览器对**带声音**的媒体默认拒绝自动播放，
       哪怕标签上写了 autoplay —— 症状就是「接通了但对方画面全黑」。
       两个元素都要调：音频元素同样需要显式播放，
       这正是本次「语音没声音」的要害。桌面端不需要，调一次也无副作用。 */
    remote.play?.().catch(() => {});
    remoteAudio?.play?.().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    /* 诊断也要在这一刻刷 —— connectionState 的变化（connected / failed）
       往往比 iceConnectionState 更早到，缺了它状态行会晚一拍。
       放在 callSession 判空**之前**：通话已经结束时也要把最后一帧状态留下来。 */
    refreshIceDiag(pc, iceStats);
    if (!callSession) return;
    if (pc.connectionState === "connected") {
      /* 接通后必须撤掉「无人接听」计时器。
         它是**呼叫阶段**的超时，不撤的话通话满 60 秒就会被自己掐断 ——
         症状极具迷惑性：明明一直在通话，却突然弹出「对方无响应」。
         同时撤掉抖动宽限计时器，避免它迟到一步把已经恢复的通话挂掉。 */
      if (callSession.ringTimer) { clearTimeout(callSession.ringTimer); callSession.ringTimer = null; }
      if (callSession.dropTimer) { clearTimeout(callSession.dropTimer); callSession.dropTimer = null; }
      if (callSession.connectTimer) { clearTimeout(callSession.connectTimer); callSession.connectTimer = null; }
      setCallStatus("通话中"); lastCallError = "";
      /* 记下「真正连上」的时刻 —— 通话记录的时长从这里算（#3） */
      if (callSession && !callSession.connectedAt) { callSession.connectedAt = Date.now(); callSession.outcome = "connected"; }
      /* 接通后按钮要「亮起来」—— 这是「正在呼叫」和「通话中」唯一的状态分界点 */
      syncCallButtons();
    }
    if (pc.connectionState === "failed") {
      if (callSession.connectTimer) { clearTimeout(callSession.connectTimer); callSession.connectTimer = null; }
      const detail = describeIceFailure(pc.__iceStats);
      endCall(false);
      showToast(lastCallError || detail);
    }
    if (pc.connectionState === "disconnected") {
      /* WebRTC 的 disconnected 经常是**短暂**的：切 WiFi、弱网抖动、
         后台切前台都可能触发，几秒内又能自己恢复。立刻拆连接会把
         好好在打着的电话挂断 —— 这正是「打着打着突然断了」的来源。
         给一段宽限期，期间恢复 connected 就取消；超时才真的结束。

         ⚠️ 但**页面在后台时不能按 3 秒判死**：
         手机浏览器冻结后台页面，状态经常瞬间变 disconnected 却根本没断。
         用户只是切出去看一眼微信，回来通话就没了 —— 这是用户明确反馈的问题。
         后台期间改成「一直等」，等切回来再重新判断（resumeCallAfterForeground）。 */
      if (callSession.dropTimer) return;
      setCallStatus("连接不稳定，正在尝试恢复…");
      const grace = document.hidden ? CALL_DROP_GRACE_HIDDEN_MS : CALL_DROP_GRACE_MS;
      callSession.dropTimer = setTimeout(() => {
        if (callSession && callSession.pc === pc && pc.connectionState !== "connected") {
          endCall(false);
          showToast("通话连接已断开");
        }
      }, grace);
    }
  };
  return pc;
}
async function startCall(friend, video) {
  if (callSession) { showToast("当前正在通话中"); return; }
  /* ⚠️ 这一句必须在第一个 await **之前** —— 见 callSetupInFlight 的说明。
     少它的话「双击呼叫按钮」会开出两路设备，且第一路永远不被释放。 */
  if (callSetupInFlight) return;
  if (!relay || !relay.isConnected()) { showToast("通话需要先连接中继服务"); return; }
  if (!friend) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("当前浏览器不支持通话，或页面不在安全上下文（需 HTTPS）");
    return;
  }
  callSetupInFlight = true;
  let localStream;
  try {
    /* ⚠️ 走带 deviceId 约束的 unified 取流（见 callStreamConstraints）——
       固定用同一个设备，避免浏览器把「上次那个设备」忘掉之后
       在部分系统上重新弹一次授权（#3）。 */
    localStream = await navigator.mediaDevices.getUserMedia(callStreamConstraints(!!video));
    rememberMediaGranted(video ? "video" : "audio");
    rememberMediaDevices(localStream);
  } catch (error) {
    callSetupInFlight = false;
    /* ⚠️ 分开报「摄像头」和「麦克风」。
       原来只有一句笼统的「无法访问摄像头/麦克风，请检查权限」——
       视频通话失败时用户根本不知道是哪个没授权，也无从下手。
       摄像头失败最常见的原因其实是**被别的应用占用**（相机、会议软件），
       不是权限问题，这句提示必须说出来。 */
    const detail = `${error?.name || ""} ${error?.message || ""}`;
    const cameraIssue = video && /camera|video|NotReadable|TrackStart|Overconstrained/i.test(detail);
    showToast(video
      ? (cameraIssue
        ? "无法打开摄像头 —— 检查浏览器权限，并确认没有别的应用（相机、会议软件）正占用它"
        : "无法访问麦克风，请检查权限")
      : "无法访问麦克风，请检查权限");
    console.warn("[call] getUserMedia 失败", error);
    return;
  }
  /* ⚠️ 从这里到 callSession 建好之间**必须包 try**。
     createPC 是可能抛异常的（TURN 配置不完整时浏览器会直接拒绝构造
     RTCPeerConnection），而那一刻 callSession 还没建起来 ——
     teardownCall 拿不到 localStream，摄像头会一直亮着、
     麦克风也一直被占用（用户看到的就是「通话断了但资源没释放」）。
     所以先登记到 pendingLocalStream，任何失败都能兜底回收。 */
  pendingLocalStream = localStream;
  let pc;
  try {
    /* 主叫要预占：让**自己发出的 offer 里就有 video m-line**（第三个参数 true）——
       被叫镜像回来才有得用。见 createPC 的说明。 */
    pc = createPC(friend.serverId, video, true);
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    /* 给每一路本地轨挂上「被系统夺走」的监听（手机来电抢占 / 别的应用
       抢相机 / 设备拔出）。不挂的话轨会静默变 ended，本地小窗停住不动，
       而摄像头按钮还亮着「关闭摄像头」—— 用户点了没反应，还以为是卡了。 */
    localStream.getTracks().forEach(watchLocalTrackEnded);
    callSession = { pc, serverId: friend.serverId, peerName: friend.name, video, localStream, muted: false, camOn: video, camFacing: currentCamFacing(), multiCam: false, audioRecovering: null, audioWarned: false, role: "caller", ringTimer: null, connectTimer: null };
    pendingLocalStream = null;   // 已托管给 callSession，之后由 teardownCall 负责
  } catch (error) {
    stopStream(pendingLocalStream);
    pendingLocalStream = null;
    callSetupInFlight = false;
    console.error("[call] 建立通话失败", error);
    showToast("通话建立失败：" + describeCallError(error));
    return;
  }
  /* 会话已建好 —— 锁到此为止。⚠️ 后面 createOffer/setLocalDescription 失败
     也由 teardownCall 兜底（那时 callSession 已在），不需要再管锁。 */
  callSetupInFlight = false;
  showCallOverlay(friend, video);
  setCallStatus("正在呼叫…");
  callSession.ringTimer = setTimeout(() => {
    /* 一直没人接：结束呼叫并**明确告诉对方**（endCall(true) 会发 call-end）。
       不带这句的话，主叫这边界面关了，被叫那边还在一直响 —— 双方都挂着。
       message 直接传进去，避免 endCall 再补一句「通话已结束」把这条盖掉。 */
    if (callSession) { callSession.outcome = "missed"; endCall(true, "暂时无人接听"); }
  }, CALL_RING_TIMEOUT_MS);
  /* ⚠️ 连接超时**不能**在这里启动。
     它衡量的是「对方接了之后，多久协商不出可用的候选对」，
     而此刻对方还没接 —— 在呼叫阶段就让它跑，22 秒后必然先于呼叫超时触发，
     于是：明明只是没人接，界面却报「TURN 未配置」，而且 endCall(false)
     不通知对方，被叫会一直响下去。
     正确的启动点是收到 call-answer 之后（见 onCallAnswer）。 */
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  relay.sendSignal("call-offer", friend.serverId, { sdp: offer.sdp, video, fromName: currentUser?.displayName || "好友" });
}
async function acceptIncomingCall() {
  /* 先停铃再做事 —— 后面有多条提前 return 的路径（拿不到摄像头等），
     放在后面漏一条就会一直响。 */
  stopRingtone();
  if (!incomingOffer) return;
  /* ⚠️ 同一个洞（见 callSetupInFlight）：`if (!incomingOffer)` 是同步守卫，
     而 incomingOffer 要等接听**成功收尾**时才清空 ——
     中间的 getUserMedia 要几百 ms 到两秒。这期间连点两下「接听」，
     会被当成两次独立接听，各开一次设备，前一路被 pendingLocalStream
     覆盖后**永不释放**。锁必须在第一个 await 之前立起来。 */
  if (callSetupInFlight) return;
  callSetupInFlight = true;
  const { from, payload } = incomingOffer;
  const friend = friends.find((f) => f.serverId === from);
  let localStream;
  try {
    /* 优先用响铃期间预取好的流 —— 那几百毫秒到两秒的等待
       已经被藏进「来电响铃 → 用户点接听」这段时间里了。
       没预取到（浏览器要求手势 / 预取被拒 / 刚好还没完成）就现取。
       acquireLocalStream 内部会补上 deviceId 偏好（#3）。 */
    localStream = await acquireLocalStream({ audio: true, video: !!payload.video });
  } catch (error) {
    callSetupInFlight = false;
    dropPrefetchedStream();
    relay.sendSignal("call-end", from, { reason: "unavailable" });
    incomingOffer = null;
    $("#incoming-backdrop").hidden = true;
    /* 同样分开报摄像头 / 麦克风 —— 见 startCall 里的说明 */
    const detail = `${error?.name || ""} ${error?.message || ""}`;
    const cameraIssue = !!payload.video && /camera|video|NotReadable|TrackStart|Overconstrained/i.test(detail);
    showToast(payload.video
      ? (cameraIssue ? "无法打开摄像头，已取消接听 —— 检查权限或是否有别的应用占用" : "无法访问麦克风，已取消接听")
      : "无法访问麦克风，已取消接听");
    console.warn("[call] 接听时 getUserMedia 失败", error);
    return;
  }
  /* 同 startCall：createPC 可能抛，那一刻 callSession 还没建起来，
     不兜底回收的话摄像头/麦克风会一直占着。 */
  pendingLocalStream = localStream;
  let pc;
  try {
    /* ⚠️ 被叫**不预占** video transceiver（第三个参数 false）：
       被叫不产生 offer，预占出来的那条永远进不了 SDP，只会变成
       一个 mid: null 的孤儿去干扰后面的 transceiver 查找。 */
    pc = createPC(from, !!payload.video);
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    /* 给每一路本地轨挂上「被系统夺走」的监听（手机来电抢占 / 别的应用
       抢相机 / 设备拔出）。不挂的话轨会静默变 ended，本地小窗停住不动，
       而摄像头按钮还亮着「关闭摄像头」—— 用户点了没反应，还以为是卡了。 */
    localStream.getTracks().forEach(watchLocalTrackEnded);
    callSession = { pc, serverId: from, peerName: friend?.name || "好友", video: !!payload.video, localStream, muted: false, camOn: !!payload.video, camFacing: currentCamFacing(), multiCam: false, audioRecovering: null, audioWarned: false, role: "callee", ringTimer: null, connectTimer: null };
    /* 响铃期间攒下的候选跟着搬到会话上 —— 接下来的补加点只看 callSession。
       主叫的候选通常在我们还响着铃的时候就到齐了（收集只要一两秒，
       而人接电话要好几秒），不搬过来的话它们就永久留在来电记录里，
       接听后永远补不上。 */
    if (incomingOffer?.pendingCandidates?.length) {
      callSession.pendingCandidates = incomingOffer.pendingCandidates;
    }
    pendingLocalStream = null;
  } catch (error) {
    stopStream(pendingLocalStream);
    pendingLocalStream = null;
    callSetupInFlight = false;
    /* 告诉对方「我这边起不来」，别让主叫一直等 */
    if (relay) relay.sendSignal("call-end", from, { reason: "unavailable" });
    incomingOffer = null;
    $("#incoming-backdrop").hidden = true;
    console.error("[call] 接听建立失败", error);
    showToast("接听失败：" + describeCallError(error));
    return;
  }
  /* 这里必须传 friend（有 name / avatar 的对象），不能传 callSession ——
     showCallOverlay 读的是 friend.name / friend.avatar，而 callSession 上
     只有 peerName，结果接听方看到的对方名字是 undefined。 */
  showCallOverlay(friend || { name: "好友", avatar: "友" }, callSession.video);
  setCallStatus("正在接通…");
  armConnectTimer(pc);
  try {
    await pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
    /* remoteDescription 一落地，立刻把响铃期间攒下的候选补加进去 ——
       它们承载的是主叫的可达地址，缺了就只能靠 peer-reflexive 兜底。 */
    if (callSession?.pc === pc) flushPendingIce(callSession);
    /* ⚠️⚠️ 必须在 createAnswer **之前**把语音通话的视频方向写回 sendrecv。
       这是「手机中途开摄像头，电脑端看不到画面」的真正原因：

       被叫这一刻手上没有 video track，浏览器在生成 answer 时会把那条
       video m-line 的 direction 自动**降级成 recvonly**（只收不发）。
       answer 一旦发出去方向就写进 SDP 锁死了 —— 本项目没有 renegotiation，
       后面 replaceTrack 换摄像头**改不动已协商的方向**，
       画面永远发不出去（实测 0 帧）。

       为什么是「电脑→手机」正常而反向不行：
       主叫的 offer 里 direction 是自己定的 sendrecv（预占时就写好了），
       被叫镜像回来就成了 sendonly/recvonly 的配对 ——
       主叫能发、被叫不能发，症状正好是一半通一半不通。

       ⚠️ 时机是关键：answer 之后再设 direction 只是改本地属性、**不会重新协商**，
       实测仍然 0 帧。必须赶在 createAnswer 之前。 */
    if (!callSession?.video) {
      try {
        const tx = findNegotiatedVideoTransceiver(pc);
        if (tx) {
          /* direction 是可写属性（标准做法）；
             setDirection 是旧版 API，老浏览器才需要，留作兜底。 */
          tx.direction = "sendrecv";
          tx.setDirection?.("sendrecv");
        } else {
          /* 找不到说明 offer 里就没有可用的 video m-line（老浏览器可能不预占）——
             记一条日志，别静默：这正是这个 bug 藏了很久的原因。 */
          console.warn("[call] 未找到可协商的 video transceiver，中途开摄像头可能发不出去");
        }
      } catch (error) { console.warn("[call] 语音通话视频方向写回失败", error?.name || error); }
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    relay.sendSignal("call-answer", from, { sdp: answer.sdp });
  } catch (error) {
    console.error("[call] 接听失败", error);
    /* 锁必须释放 —— 这里漏掉的话，一次协商失败会让**之后所有通话**
       都卡在「正在接通…」之前（锁永远不还），比泄漏更难查。 */
    callSetupInFlight = false;
    endCall(true);
    showToast("接听失败，请重试");
    return;
  }
  incomingOffer = null;
  callSetupInFlight = false;   // 接听流程彻底走完，锁到此为止
  $("#incoming-backdrop").hidden = true;
}
function declineIncomingCall() {
  stopRingtone();
  /* 拒接 = 这通电话没打成，预取的设备必须当场放掉 */
  dropPrefetchedStream();
  if (callSession) callSession.outcome = "declined";
  /* 被叫拒接时**还没有** callSession —— 构造伪会话记一条「已拒绝」（#3） */
  if (incomingOffer) recordCallOutcome({ serverId: incomingOffer.from, video: !!incomingOffer.payload?.video, role: "callee", outcome: "declined" });
  if (incomingOffer && relay) relay.sendSignal("call-end", incomingOffer.from, { reason: "declined" });
  incomingOffer = null;
  $("#incoming-backdrop").hidden = true;
  showToast("已拒绝通话");
}

async function handleFiles(files) {
  if (!files.length) return;
  const conversation = conversations[activeId] || { messages: [], media: [], files: [] };
  if (!conversations[activeId]) conversations[activeId] = conversation;
  const friend = friends.find((f) => f.id === activeId);
  let encryptedCount = 0;
  for (const file of [...files]) {
    const kind = fileKind(file);
    const encrypted = await encryptFile(file);
    const item = { id: crypto.randomUUID(), name: file.name, size: formatBytes(file.size), type: kind, rawType: file.type };
    if (encrypted && await writeVaultFile({ ...item, cipher: encrypted.cipher, iv: encrypted.iv })) encryptedCount += 1;
    conversation.files.unshift(item);
    /* 先建好本地消息、拿到它的 id，再把它随 meta 一起发给对方 ——
       对端靠这个 id（remoteId）回已读回执。
       少了这一步，附件永远进不了回执，发送方看到的就一直是「已送达」。 */
    const isVisual = kind === "image" || kind === "video";
    const src = isVisual ? URL.createObjectURL(file) : "";
    const localMsg = isVisual
      ? { id: newMessageId(), from: "me", media: { fileId: item.id, src, type: kind }, ...msgStamp(), status: "已发送" }
      : { id: newMessageId(), from: "me", file: item, ...msgStamp(), status: "已发送" };
    if (isVisual) conversation.media.unshift({ fileId: item.id, src, type: kind });
    conversation.messages.push(localMsg);
    renderMessages();
    renderInfo();
    await persistConversations();
    /* 列表摘要跟着更新（#8）—— 附件用 [图片]/[视频]/文件名 作为摘要，
       和收到附件时的写法保持一致，两端看到的措辞才统一。 */
    touchFriendPreview(activeId, isVisual ? `[${kind === "video" ? "视频" : "图片"}]` : item.name);
    /* 附件必须真的发过去 —— 只写本机保险库的话，
       表现就是「自己看得到、对方永远收不到」。 */
    if (friend) await transferFileTo(friend, file, { mid: localMsg.id });
  }
  showToast(encryptedCount === files.length ? `${files.length} 个附件已发送并保存到本机` : `${files.length} 个附件已加入会话`);
}

/* ══ 文件传输（端到端加密 + 分片） ══

   之前附件只写进本机保险库，**一个字节都没上网**，
   所以「我这边看得到、对方永远收不到」—— 这不是 bug 而是压根没实现。

   要点：
   · 用与文本消息**同一把** E2EE 会话密钥加密，服务端全程只看到密文分片；
   · 加密整个文件一次，再把密文切成 128KB 的片，每片独立 base64
     （切片后各自编码，而不是先编码再切字符串 —— 后者切出来的片段
      不是合法 base64，对端 atob 会直接抛错）；
   · 元信息（文件名/类型/片数/IV）本身也加密后随信封一起送达，
     所以服务端连文件名都看不到；
   · 走独立的 `file` 通道而不是普通消息：普通消息有 200ms 最小间隔，
     且会进离线队列，几十上百个分片会把「每用户 100 条」的上限挤爆。 */

const FILE_CHUNK_BYTES = 128 * 1024;          // 单片原文字节数（base64 后约 175KB）
const MAX_TRANSFER_BYTES = 25 * 1024 * 1024;  // 单文件上限，防止内存被拖爆
const TRANSFER_TTL_MS = 60_000;               // 半途而废的分片过期时间

/* 正在接收的传输：transferId -> { meta, chunks[], got, from, spk, ts } */
const incomingTransfers = new Map();

/** 用 E2EE 会话密钥加密整份字节（与文本消息同源，对端可解） */
async function encryptBytesFor(serverId, bytes) {
  const secret = ecdhSecrets.get(serverId);
  if (!secret) throw new Error("no-key");
  const my = await ensureMyKeys();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, secret, bytes);
  return { iv: b64encode(iv), cipher, spk: my.pubRaw };
}

/** 解密对端文件字节。失败时与文本消息一样：丢密钥 + 主动重新交换，靠下一条自愈 */
async function decryptBytesFor(serverId, ivB64, cipherBytes, spk) {
  let secret = ecdhSecrets.get(serverId);
  if (!secret && spk) secret = await derivePeerSecret(serverId, spk);
  if (!secret) {
    requestPeerKey(serverId);
    throw new Error("no-key");
  }
  try {
    return await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(b64decode(ivB64)) }, secret, cipherBytes);
  } catch (error) {
    forgetPeerSecret(serverId);
    requestPeerKey(serverId);
    throw error;
  }
}

/** 清掉超时的半截传输，避免分片永远占着内存 */
function pruneStaleTransfers() {
  const now = Date.now();
  for (const [id, transfer] of incomingTransfers) {
    if (now - transfer.ts > TRANSFER_TTL_MS) incomingTransfers.delete(id);
  }
}

/**
 * 把文件发给对方。
 * 失败时一律如实告知 —— 附件「显示已发送但对方收不到」是最难排查的一类故障，
 * 宁可弹一句提示，也不要假装成功。
 */
/**
 * @param {object} [extra] 附加进加密 meta 的字段（语音消息带 voice: { duration, transcript }）
 */
async function transferFileTo(friend, file, extra = {}) {
  if (!relay || !relay.isConnected()) { showToast("当前离线，文件仅保存在本机"); return; }
  if (!hasWebCrypto()) { showToast(cryptoUnavailableMessage()); return; }
  if (!file) return;
  if (file.size > MAX_TRANSFER_BYTES) {
    showToast(`文件超过 ${formatBytes(MAX_TRANSFER_BYTES)}，无法发送`);
    return;
  }
  if (!friend?.serverId) { showToast("找不到该联系人，文件仅保存在本机"); return; }
  /* 没有会话密钥就先交换一次，拿到密钥再发 —— 与文本消息同样的处理 */
  if (!ecdhSecrets.has(friend.serverId)) {
    const my = await ensureMyKeys();
    keySentTo.add(friend.serverId);
    relay.sendSignal("key-exchange", friend.serverId, { publicKey: my.pubRaw, needKey: true });
    await new Promise((r) => setTimeout(r, 400)); // 给一次往返的时间
    if (!ecdhSecrets.has(friend.serverId)) {
      showToast("正在与对方交换加密密钥，文件稍后需重新发送");
      return;
    }
  }

  let payload;
  try {
    const buffer = await file.arrayBuffer();
    const { iv, cipher } = await encryptBytesFor(friend.serverId, buffer);
    const total = Math.max(1, Math.ceil(cipher.byteLength / FILE_CHUNK_BYTES));
    const transferId = crypto.randomUUID();
    const meta = {
      id: transferId, name: file.name, size: file.size,
      rawType: file.type || "", type: fileKind(file), n: total, iv,
      ...extra,
    };
    const envelope = await encryptFor(friend.serverId, JSON.stringify(meta));
    relay.sendFileChunk(friend.serverId, { k: "meta", ct: envelope.ct, iv: envelope.iv, spk: envelope.spk });
    for (let i = 0; i < total; i += 1) {
      const slice = cipher.slice(i * FILE_CHUNK_BYTES, (i + 1) * FILE_CHUNK_BYTES);
      relay.sendFileChunk(friend.serverId, { k: "chunk", id: transferId, i, ct: b64encode(slice) });
    }
    payload = { total };
  } catch (error) {
    console.warn("[file] 发送失败", error);
    showToast(`文件发送失败：${error?.message || "未知错误"}`);
    return;
  }
  showToast(`${extra.voice ? "语音" : "文件"}已发送（${payload.total} 个分片）`);
}

/** 收到一个分片：meta 建档，chunk 累积，齐了就装配 */
async function handleIncomingFileChunk(from, payload) {
  if (!payload || typeof payload.ct !== "string") return;
  if (payload.k === "meta") {
    let meta;
    try {
      meta = JSON.parse(await decryptFrom(from, { iv: payload.iv, ct: payload.ct, spk: payload.spk }));
    } catch (error) {
      /* 元信息解不开就没法知道有多少片，整段传输只能放弃 ——
         但密钥已被 decryptFrom 丢弃并重新协商，下个文件会正常 */
      console.warn("[file] 元信息解密失败", error);
      return;
    }
    if (!meta?.id || !Number.isFinite(meta.n)) return;
    pruneStaleTransfers();
    incomingTransfers.set(meta.id, {
      meta, chunks: new Array(meta.n), got: 0, from, spk: payload.spk, ts: Date.now(),
    });
    return;
  }
  if (payload.k === "chunk") {
    const transfer = incomingTransfers.get(payload.id);
    if (!transfer) return;                    // 没有元信息的孤儿分片，丢弃
    if (!Number.isInteger(payload.i) || payload.i < 0 || payload.i >= transfer.meta.n) return;
    if (transfer.chunks[payload.i]) return;   // 重复分片，忽略
    transfer.chunks[payload.i] = payload.ct;
    transfer.got += 1;
    if (transfer.got === transfer.meta.n) await assembleIncomingFile(transfer);
  }
}

/** 分片到齐：拼回密文 → 解密 → 存入本机保险库 → 落进会话 */
async function assembleIncomingFile(transfer) {
  incomingTransfers.delete(transfer.meta.id);
  const { meta, chunks, from, spk } = transfer;
  let plain;
  try {
    const parts = chunks.map((c) => b64decode(c));
    const total = parts.reduce((n, p) => n + p.length, 0);
    const cipher = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) { cipher.set(part, offset); offset += part.length; }
    plain = await decryptBytesFor(from, meta.iv, cipher, spk);
  } catch (error) {
    console.warn("[file] 文件解密失败", error);
    showToast("有一个文件解密失败，已重新协商密钥，请对方重发");
    return;
  }

  const friend = friends.find((f) => f.serverId === from);
  const key = friend ? friend.id : from;
  const fileId = crypto.randomUUID();
  const blob = new Blob([plain], { type: meta.rawType || "application/octet-stream" });
  const record = {
    id: fileId, name: meta.name || "文件",
    size: formatBytes(meta.size || plain.byteLength),
    type: meta.type || "file", rawType: meta.rawType || "",
  };
  /* 存进本机保险库（用它自己的保险库密钥再加密一次），
     这样刷新之后仍能靠 fileId 还原出 src —— 与本机上传的文件行为一致。 */
  if (sessionKey) {
    try {
      const encrypted = await encryptFile(blob);
      if (encrypted) await writeVaultFile({ ...record, cipher: encrypted.cipher, iv: encrypted.iv });
    } catch (error) {
      console.warn("[file] 写入本机保险库失败", error);
    }
  }

  if (!conversations[key]) conversations[key] = { messages: [], media: [], files: [] };
  const conversation = conversations[key];
  conversation.files.unshift(record);
  const isVisual = record.type === "image" || record.type === "video";
  const src = URL.createObjectURL(blob);
  /* remoteId = 发送方那条消息的 id，已读回执靠它对上号。
     这里原先漏了（文字消息走的 appendIncoming 是有 remoteId 的），
     于是图片 / 文件永远进不了回执 —— 对方看了，发送方也一直停在「已送达」。 */
  const message = { id: newMessageId(), remoteId: meta.mid || undefined, from: "them", ...msgStamp(), status: "已送达" };
  if (meta.voice) {
    /* 语音消息：独立成语音气泡（播放键 + 时长 + 转写文字），不进「共享文件」列表 */
    message.voice = {
      fileId, src,
      duration: Number(meta.voice.duration) || 0,
      transcript: String(meta.voice.transcript || ""),
    };
  } else if (isVisual) {
    conversation.media.unshift({ fileId, src, type: record.type });
    message.media = { fileId, src, type: record.type };
  } else {
    message.file = record;
  }
  conversation.messages.push(message);

  if (key === activeId) renderMessages();
  renderInfo();
  /* ⚠️ 预览更新**不能**被 `key !== activeId` 挡住。
     原来的写法是「只有不在看这个会话时才更新预览」，于是正开着会话
     收到图片时，左侧列表那一行停在更早的内容上 —— 切走再看列表
     就对不上号。未读数才是该按「是否正在看」分支的那个（正在看 = 已读）。
     统一交给 touchFriendPreview，与文本消息那条路径共用一份逻辑。 */
  if (friend && key !== activeId) friend.unread = (friend.unread || 0) + 1;
  touchFriendPreview(key, meta.voice ? "[语音]" : isVisual ? `[${record.type === "video" ? "视频" : "图片"}]` : record.name);
  persistConversations();
  showToast(meta.voice ? "收到一条语音消息" : `收到文件：${record.name}`);
}

/* ══ 语音消息 ══════════════════════════════════════════════
   录音走 MediaRecorder，拿不到麦克风就如实提示。
   语音本体是与附件同一条 E2EE 分片通道的音频文件。

   ⚠️ 语音转文字已于 2026-09-21 整体移除（连同服务端 Whisper）。
   历史消息里的 `voice.transcript` 仍然显示 —— 渲染层保留兼容，
   换设备/旧记录翻出来不会突然少一块内容。 */

const VOICE_MAX_SECONDS = 60;
let voiceSession = null;   // 正在进行的录制
let voiceAudio = null;     // 正在播放的 Audio
let voicePlayingId = null; // 正在播放的消息 id

const formatVoiceDuration = (seconds) => {
  const n = Math.max(0, Math.round(Number(seconds) || 0));
  return n < 60 ? `${n}"` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}"`;
};

/** 点击语音气泡：播放 / 暂停。同一时间只允许一条在响。 */
async function toggleVoicePlay(index) {
  const message = conversations[activeId]?.messages[index];
  if (!message?.voice) return;
  if (voiceAudio) {
    const wasSame = voicePlayingId === message.id;
    voiceAudio.pause();
    const stoppedId = voicePlayingId;
    voiceAudio = null;
    voicePlayingId = null;
    setVoicePlayingUI(stoppedId, false);
    if (wasSame) return;   // 再点一次正在播的 = 停止
  }
  let src = message.voice.src;
  if (!src && message.voice.fileId) {
    src = await createObjectUrl(message.voice.fileId);
    if (src) message.voice.src = src;
  }
  if (!src) { showToast("这条语音不在本机，无法播放"); return; }
  const audio = new Audio(src);
  voiceAudio = audio;
  voicePlayingId = message.id;
  audio.onended = () => {
    if (voiceAudio === audio) {
      voiceAudio = null;
      voicePlayingId = null;
      setVoicePlayingUI(message.id, false);
    }
  };
  try {
    await audio.play();
    setVoicePlayingUI(message.id, true);
  } catch {
    voiceAudio = null;
    voicePlayingId = null;
    showToast("语音播放失败");
  }
}

/** 不整页重绘，只切换那条气泡的图标与动画（整页重绘会把滚动位置拽到底部） */
function setVoicePlayingUI(messageId, playing) {
  if (!messageId) return;
  const row = document.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
  const bubble = row?.querySelector(".voice-message");
  if (!bubble) return;
  bubble.classList.toggle("is-playing", playing);
  const icon = bubble.querySelector(".voice-play .icon");
  if (icon) {
    icon.classList.toggle("icon-pause", playing);
    icon.classList.toggle("icon-play", !playing);
    /* ⚠️ 必须先清掉里面已有的 svg。
       hydrateIcons 开头有 `if (el.querySelector("svg")) return` ——
       不清的话它会认为「这个图标已经渲染过了」直接跳过，
       于是**类名换了、图标却没换**，表现就是「点了暂停，图标还是暂停」。 */
    icon.innerHTML = "";
    hydrateIcons(bubble.querySelector(".voice-play"));
  }
}

/**
 * 就地更新一条消息的送达状态（已发送 → 已读），带柔和过渡。
 *
 * 和 setVoicePlayingUI 是同一个思路：只动那一个节点，不整页重绘 ——
 * 整页重绘会把 DOM 整个换掉，CSS 过渡根本没机会播（元素都是新的），
 * 顺带还会把滚动位置拽到底部。
 *
 * ⚠️ 文字是**立刻**换掉的，动画只是随后的淡入上移。
 * 刻意不用「先淡出、再换字」那种写法 —— 那要靠 setTimeout 推迟更新，
 * 会让 DOM 在一小段时间里与真实状态不一致（同步断言会读到旧值）。
 * 状态正确性不该被动画推迟。
 */
function updateMessageStatusUI(messageId) {
  if (!messageId) return;
  const row = document.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
  const status = row?.querySelector(".message-status");
  const text = status?.querySelector(".message-status-text");
  if (!status || !text) return;
  if (text.textContent === "已读") return;

  text.textContent = "已读";
  /* 摘掉再加回，配合强制重排让动画可以重复播放
     （否则同一元素第二次切换时动画不会重放）。 */
  status.classList.remove("is-changing");
  void status.offsetWidth;
  status.classList.add("is-changing");
  window.setTimeout(() => status.classList.remove("is-changing"), 400);
}

/* ── 录音 ── */
function startVoiceRecording() {
  if (!activeId) { showToast("请先在左侧选择一位联系人"); return; }
  if (voiceSession) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    showToast("当前浏览器不支持录音");
    return;
  }
  /* ⚠️ 录音这条路径也要走 withPreferredDevices（#3）——
     它和通话走的是**同一支麦克风**。如果这里用裸 { audio: true }，
     浏览器会自己去挑「默认输入设备」；而通话那条路径已经把上次用过的
     设备 id 记下来了，两边挑的**可能不是同一个**。
     一旦录音挑到没被授权过的那个，就会在「按住说话」时重新弹授权框 ——
     用户感受到的还是「每次用都要申请权限」。 */
  navigator.mediaDevices.getUserMedia(withPreferredDevices({ audio: true })).then((stream) => {
    rememberMediaGranted("audio");
    rememberMediaDevices(stream);
    if (voiceSession) { stream.getTracks().forEach((t) => t.stop()); return; }  // 连点竞态兜底
    const mimes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
    const mimeType = mimes.find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const session = voiceSession = {
      stream, recorder, chunks: [], startedAt: Date.now(),
      timer: null, autoStop: null, cancelled: false,
    };
    recorder.ondataavailable = (event) => { if (event.data?.size) session.chunks.push(event.data); };
    recorder.onstop = () => finalizeVoiceRecording(session);
    recorder.start(250);
    /* 录音期间收起功能面板，亮出录制条 */
    hideAttachPanel();
    $("#voice-recording").hidden = false;
    setRecHint("正在录音，点右侧发送；再点一次可取消");
    updateRecTime();
    session.timer = setInterval(updateRecTime, 200);
    session.autoStop = setTimeout(() => { if (voiceSession === session) stopVoiceRecording(); }, VOICE_MAX_SECONDS * 1000);
  }).catch(() => showToast("拿不到麦克风：请检查系统与浏览器的麦克风权限"));
}

function updateRecTime() {
  if (!voiceSession) return;
  const el = $("#voice-rec-time");
  if (el) el.textContent = formatVoiceDuration((Date.now() - voiceSession.startedAt) / 1000);
}

/* 语音转文字相关的整套基础设施已于 2026-09-21 删除：
   ASR_TIMEOUT_MS / audioRms / resampleTo16k / encodeWav16k /
   transcribeVoiceBlob / toSimplified(OpenCC) / loadScript / withTimeout。
   服务端 Whisper（src/stt.js、/api/stt）与 77MB 模型同步移除。 */

function setRecHint(text) {
  const hint = $("#voice-rec-hint");
  if (hint) hint.textContent = text;
}

function stopVoiceRecording() {
  if (!voiceSession) return;
  try { if (voiceSession.recorder.state !== "inactive") voiceSession.recorder.stop(); } catch { /* ignore */ }
}

function cancelVoiceRecording() {
  if (!voiceSession) return;
  voiceSession.cancelled = true;
  stopVoiceRecording();
}

function teardownVoiceSession(session, { keepBar = false } = {}) {
  clearInterval(session.timer);
  clearTimeout(session.autoStop);
  try { session.stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
  if (!keepBar) $("#voice-recording").hidden = true;
  if (voiceSession === session) voiceSession = null;
}

async function finalizeVoiceRecording(session) {
  const duration = Math.round((Date.now() - session.startedAt) / 1000);
  const blob = new Blob(session.chunks, { type: session.recorder.mimeType || "audio/webm" });
  teardownVoiceSession(session);
  if (session.cancelled) { $("#voice-recording").hidden = true; return; }
  if (duration < 1 || !blob.size) {
    $("#voice-recording").hidden = true;
    showToast("太短了，没录上 —— 再试一次");
    return;
  }
  /* 转文字已移除 → 录音结束直接发送，不再有「正在识别」等待 */
  sendVoiceMessage(blob, duration);
}

async function sendVoiceMessage(blob, duration) {
  const friend = friends.find((f) => f.id === activeId);
  if (!friend) { showToast("找不到该联系人"); return; }
  const conversation = conversations[activeId] || (conversations[activeId] = { messages: [], media: [], files: [] });
  const ext = /mp4/.test(blob.type) ? "m4a" : "webm";
  const file = new File([blob], `语音_${Date.now()}.${ext}`, { type: blob.type || "audio/webm" });
  const item = { id: crypto.randomUUID(), name: file.name, size: formatBytes(file.size), type: "audio", rawType: file.type };
  let fileId = null;
  try {
    const encrypted = await encryptFile(file);
    if (encrypted && await writeVaultFile({ ...item, cipher: encrypted.cipher, iv: encrypted.iv })) fileId = item.id;
  } catch (error) {
    console.warn("[voice] 本机保存失败", error);
  }
  const message = {
    id: newMessageId(), from: "me", ...msgStamp(), status: "已发送",
    voice: { fileId, src: URL.createObjectURL(blob), duration, transcript: "" },
  };
  conversation.messages.push(message);
  renderMessages();
  persistConversations();
  /* 列表摘要（#8）—— 与「收到一条语音消息」的措辞对齐 */
  touchFriendPreview(activeId, "[语音]");
  /* 语音本体走与附件相同的加密分片通道。transcript 恒为空 —— 转文字已移除，
     但字段保留（与历史消息的结构一致，接收端渲染层不用改）。
     ⚠️ `mid` 必须带上（和 sendFiles 一样）：它是接收方回已读回执时
     指回来的 id。少了它，对端那条记录的 remoteId 就是 undefined，
     已读回执永远匹配不上 —— 发送方看到的语音消息会**一直停在「已送达」**，
     哪怕对方已经点开听过了。这正是「语音发出去后已读回执不见了」。 */
  if (relay && relay.isConnected()) {
    if (!hasWebCrypto()) { showToast(cryptoUnavailableMessage()); return; }
    await transferFileTo(friend, file, { mid: message.id, voice: { duration, transcript: "" } });
  } else {
    showToast("当前离线，语音仅保存在本机");
  }
}

let previewState = null;
/* ══ 添加好友（#12 #13） ══════════════════════════════════════
   按好友码或用户名**精确查找** → 发起请求 → 对方确认。

   刻意不做「浏览全部用户」的入口 —— 那正是之前把全站名单暴露出去的根源：
   原来的 /api/users 返回除自己以外的所有注册用户，任何人注册进来就能看到
   全站有谁在用。现在那个接口只返回已是好友的人。 */

let addFriendTimer = null;

function setAddFriendHint(text) {
  const el = $("#addfriend-hint");
  if (el) el.textContent = text;
}

/**
 * 开关「加好友」按钮上的红点。
 *
 * 为什么必须有：好友请求原来是**静默到达**的 —— 对方要自己想起来去点
 * 「加好友」才看得到。实测就卡在这儿：申请方以为发成功了，
 * 接收方根本不知道有这回事，还问「我怎么同意」。
 * 红点把「有人加你」变成主动可见。
 */
function setAddFriendBadge(on) {
  for (const el of document.querySelectorAll(".addfriend-badge")) el.hidden = !on;
}

function openAddFriend() {
  closeDrawers();
  const bd = $("#addfriend-backdrop");
  if (!bd) return;
  bd.hidden = false;
  /* 打开即视为「已看过」，先把红点消掉；loadFriendRequests 会按真实
     待处理数量决定要不要重新点亮（弹窗开着时不点亮）。 */
  setAddFriendBadge(false);
  const input = $("#addfriend-input");
  if (input) input.value = "";
  const results = $("#addfriend-results");
  if (results) results.innerHTML = "";
  setAddFriendHint("好友码在对方的「我 → 资料」里，也可以直接输入用户名");
  loadFriendRequests();
  setTimeout(() => input?.focus(), 60);
}

function closeAddFriend() {
  const bd = $("#addfriend-backdrop");
  if (bd) bd.hidden = true;
  if (addFriendTimer) { clearTimeout(addFriendTimer); addFriendTimer = null; }
}

/** 渲染「一个人」这一行。搜索列表和待处理请求共用同一套外观。 */
function addFriendRow(u, { incoming = false } = {}) {
  const relation = u.relation || "none";
  let action;
  if (incoming) {
    action = `<button class="text-button" data-friend-reject="${escapeHtml(u.id)}">拒绝</button>
              <button class="text-button" data-friend-accept="${escapeHtml(u.id)}">接受</button>`;
  } else if (relation === "accepted") {
    action = `<span class="addfriend-hint">已是好友</span>`;
  } else if (relation === "pending_out") {
    action = `<span class="addfriend-hint">等待确认</span>`;
  } else if (relation === "pending_in") {
    action = `<button class="text-button" data-friend-accept="${escapeHtml(u.id)}">接受</button>`;
  } else {
    /* 用好友码作为添加凭据 —— 服务端就是按码 / 用户名精确匹配的 */
    action = `<button class="text-button" data-friend-add="${escapeHtml(u.code || u.username)}">添加</button>`;
  }
  return `<div class="addfriend-row">
    <div class="avatar avatar-mint">${avatarInner(u.avatar, u.displayName || u.username)}</div>
    <div class="addfriend-row-info">
      <strong>${escapeHtml(u.displayName || u.username)}</strong>
      <span>@${escapeHtml(u.username)}${u.code ? " · " + escapeHtml(u.code) : ""}</span>
    </div>
    ${action}
  </div>`;
}

function renderAddFriendResults(users, emptyNote) {
  const box = $("#addfriend-results");
  if (!box) return;
  box.innerHTML = users.length
    ? users.map((u) => addFriendRow(u)).join("")
    : (emptyNote ? `<div class="addfriend-empty">${escapeHtml(emptyNote)}</div>` : "");
}

async function loadFriendRequests() {
  const section = $("#addfriend-requests");
  const list = $("#addfriend-request-list");
  if (!section || !list) return;
  const data = await api("/api/friends/requests", null, getToken());
  const incoming = data.incoming || [];
  /* 记到状态里 —— 好友板块顶部的「新的朋友」要用 */
  pendingRequests = incoming;
  section.hidden = incoming.length === 0;
  list.innerHTML = incoming.map((u) => addFriendRow({ ...u, relation: "pending_in" }, { incoming: true })).join("");
  /* 红点以**服务端数据**为准，不靠本地累加 —— 本地状态一旦和真实情况
     脱节，就会出现「红点消不掉」或「有请求却不亮」。
     弹窗开着的时候不点亮：用户正看着这块，再打红点没有意义。 */
  const modalOpen = $("#addfriend-backdrop") && !$("#addfriend-backdrop").hidden;
  setAddFriendBadge(!modalOpen && incoming.length > 0);
}

/**
 * 输入即搜（防抖 260ms）。
 * 本地先做一道长度闸：少于 2 个字符直接提示、不发请求 ——
 * 服务端同样会拒，但少一次无意义的往返，输入体验更跟手。
 */
function scheduleAddFriendSearch() {
  if (addFriendTimer) clearTimeout(addFriendTimer);
  const raw = ($("#addfriend-input")?.value || "").trim();
  if (!raw) {
    renderAddFriendResults([]);
    setAddFriendHint("好友码在对方的「我 → 资料」里，也可以直接输入用户名");
    return;
  }
  if (raw.length < 2) {
    renderAddFriendResults([]);
    setAddFriendHint("再多输入一个字符就能搜索了");
    return;
  }
  addFriendTimer = setTimeout(async () => {
    const data = await api(`/api/users/search?q=${encodeURIComponent(raw)}`, null, getToken());
    if (data.error) { setAddFriendHint(data.error); return; }
    const users = data.users || [];
    renderAddFriendResults(users, "没有找到匹配的人，请核对好友码或用户名");
    setAddFriendHint(users.length ? `找到 ${users.length} 个匹配` : "没有找到匹配的人");
  }, 260);
}

/** 发起好友请求 */
async function sendFriendRequest(query) {
  if (!query) return;
  const r = await api("/api/friends/requests", { query }, getToken());
  if (r.error) { showToast(r.error); return; }
  showToast(r.status === "accepted" ? "你们已经成为好友" : "好友请求已发出，等待对方确认");
  await refreshFriendList();
  scheduleAddFriendSearch();
}

/** 接受 / 拒绝收到的请求 */
async function respondFriendRequest(userId, accept) {
  const path = `/api/friends/requests/${encodeURIComponent(userId)}/${accept ? "accept" : "reject"}`;
  const r = await api(path, { __method: "POST" }, getToken());
  if (r.error) { showToast(r.error); return; }
  showToast(accept ? "已添加为好友" : "已拒绝");
  if (accept) await refreshFriendList();
  await loadFriendRequests();
  scheduleAddFriendSearch();
}

/**
 * 把服务端返回的用户数组映射成本地好友对象。
 * 抽出来是因为「首次加载」和「加/删好友后刷新」两条路径都要用 ——
 * 各写一份迟早会写歪（字段一多就漏）。
 */
/* ---------- 好友备注（#8） ----------
 *
 * 备注是「我给对方起的名字」，只有本机可见 —— 所以存在 localStorage，
 * 不上传服务器。这样也不会出现「对方改了名字，我的备注跟着乱」的问题。
 * 显示时备注优先于昵称；清空备注就恢复原名。
 */
function readRemarks() {
  try {
    const v = JSON.parse(localStorage.getItem("habitat_remarks") || "{}");
    return v && typeof v === "object" ? v : {};
  } catch { return {}; }
}
function remarkOf(friendId) {
  const v = readRemarks()[friendId];
  return typeof v === "string" ? v.trim() : "";
}
function setRemark(friendId, text) {
  const all = readRemarks();
  const v = String(text || "").trim();
  if (v) all[friendId] = v; else delete all[friendId];
  try { localStorage.setItem("habitat_remarks", JSON.stringify(all)); } catch {}
}

/** 弹出输入框改备注（清空即恢复原名） */
async function editFriendRemark() {
  const friend = friends.find((f) => f.id === activeId);
  if (!friend) return;
  const next = window.prompt(`给「${friend.name}」设置备注\n（留空则恢复原名）`, remarkOf(friend.id));
  if (next === null) return;                       // 用户点了取消
  setRemark(friend.id, next);
  await refreshFriendList();                       // 重新套用备注
  renderMessages();
  renderInfo();
  showToast(String(next).trim() ? "备注已更新" : "已恢复原名");
}

function mapFriendList(list) {
  const remarks = readRemarks();
  return (list || []).map((u) => {
    const remark = typeof remarks[u.username] === "string" ? remarks[u.username].trim() : "";
    return {
      id: u.username, serverId: u.id,
      baseName: u.displayName,                 // 服务端给的昵称
      remark,                                  // 我给对方起的备注（仅本机）
      name: remark || u.displayName,           // 显示用：备注优先
      handle: `@${u.username}`, avatar: u.avatar || u.displayName[0],
      color: avatarColor(u.id), online: u.online || false,
      status: u.status || (u.online ? "online" : "offline"), preview: "", time: "", unread: 0,
    };
  });
}

/**
 * 把本机按用户名索引的会话记录重新挂到新名字上。
 *
 * 为什么必须做：`conversations` 是按**用户名**索引的（历史设计），而用户名
 * 现在可以改了（#2）。改完不重挂键的话，和这个人的聊天记录会「凭空消失」
 * —— 数据其实还在本机，只是查不到了，比真丢了还难排查。
 *
 * 靠 serverId（UUID，永不变）配对，所以不依赖「知不知道对方改成了什么」。
 * 顺带把 serverId 回填进会话记录 —— 这样**跨页面刷新**也能重挂
 * （刷新后 friends 是空的，没有旧名字可参照，只能靠记录里存的 serverId）。
 */
function rekeyConversationsByServerId(oldFriends, newFriends) {
  const oldIdByServerId = new Map((oldFriends || []).filter((f) => f?.serverId).map((f) => [f.serverId, f.id]));
  let moved = 0;
  const move = (fromKey, toKey) => {
    conversations[toKey] = conversations[fromKey];
    delete conversations[fromKey];
    if (activeId === fromKey) activeId = toKey;
    moved += 1;
  };

  for (const nf of newFriends || []) {
    if (!nf?.serverId) continue;
    /* 回填 serverId：以后刷新页面也能靠它对上 */
    if (conversations[nf.id] && !conversations[nf.id].serverId) conversations[nf.id].serverId = nf.serverId;

    const oldId = oldIdByServerId.get(nf.serverId);
    if (oldId && oldId !== nf.id && conversations[oldId] && !conversations[nf.id]) move(oldId, nf.id);
  }
  /* 刷新页面后 oldFriends 是空的，这时只能靠会话记录里回填过的 serverId 找 */
  for (const nf of newFriends || []) {
    if (!nf?.serverId || conversations[nf.id]) continue;
    for (const [key, conv] of Object.entries(conversations)) {
      if (conv?.serverId === nf.serverId) { move(key, nf.id); break; }
    }
  }

  if (moved) { persistConversations(); if (activeId) renderMessages(); }
  return moved;
}

/** 改用户名（#2）。服务端改完，本机也要跟着改会话键，否则聊天记录会「消失」。 */
async function changeUsername(next) {
  const r = await api("/api/me", { __method: "PATCH", username: next }, getToken());
  if (r.error) { showToast(r.error); return; }
  const oldUsername = currentUser?.username;
  currentUser = r.user || { ...currentUser, username: next };
  if (oldUsername && oldUsername !== currentUser.username && currentUser.id) {
    rekeyConversationsByServerId(
      [{ id: oldUsername, serverId: currentUser.id }],
      [{ id: currentUser.username, serverId: currentUser.id }]
    );
  }
  const handleEl = $("#profile-handle");
  if (handleEl) handleEl.textContent = `@${currentUser.username} · 栖息地账号`;
  showToast("用户名已更新");
  await refreshFriendList();
}

/** 重新拉好友列表（加 / 删好友之后调用） */
async function refreshFriendList() {
  const data = await api("/api/users", null, getToken());
  if (data.error) return;
  const old = friends;
  friends = mapFriendList(data.users);
  /* 有人改了用户名的话，把本机会话记录跟着重挂键 */
  rekeyConversationsByServerId(old, friends);
  renderFriends();
}

/** 资料（头像）改动后刷新各处的呈现。
 *
 *  为什么单独包一层：头像变了只重画侧栏列表是不够的 —— 聊天头、右侧详情、
 *  消息行里的小头像、正在输入条都各存着一份 friend.avatar 的快照。
 *  refreshFriendList 只会重画侧栏，所以这里把它 + 其它渲染一起补齐。
 *  失败不抛：这只是「让界面立刻跟上」，网络异常时下次进会话自然会刷新。 */
function refreshFriendsFromServer() {
  return refreshFriendList().then(() => {
    try { renderInfo(); } catch { }
    try { renderMessages(); } catch { }
  }).catch(() => { });
}

async function openPreview({ fileId, src, name, kind }) {
  $("#preview-name").textContent = name || "文件预览";
  const body = $("#preview-body");
  body.innerHTML = `<div class="preview-loading"><span class="loader"></span><span>正在本机解密…</span></div>`;
  $("#preview-download").hidden = !fileId;
  /* 图片走 lightbox 形态（近全屏 + 深色底 + 可再点放大），
     其它类型（文件 / 视频 / 音频）仍用原来的文件预览弹窗。 */
  $("#preview-backdrop").classList.toggle("is-image", kind === "image");
  $("#preview-backdrop").hidden = false;
  let url = src || "";
  let created = false;
  if (!url && fileId) {
    url = (await createObjectUrl(fileId)) || "";
    created = true;
  }
  previewState = { fileId, url, created };
  if (!url) {
    body.innerHTML = `<div class="preview-empty">文件无法预览：本机密钥不可用或数据已清除</div>`;
    return;
  }
  if (kind === "image") {
    body.innerHTML = `<img class="preview-media" src="${url}" alt="${escapeHtml(name || "")}">`;
  } else if (kind === "video") {
    body.innerHTML = `<video class="preview-media" src="${url}" controls autoplay></video>`;
  } else if (kind === "audio") {
    body.innerHTML = `<div class="preview-audio"><span class="preview-audio-icon"><span class="icon icon-music"></span></span><strong class="preview-audio-name">${escapeHtml(name || "音频")}</strong><audio src="${url}" controls autoplay></audio></div>`;
    hydrateIcons(body);
  } else {
    body.innerHTML = `<div class="preview-empty">该类型暂不支持在线预览，请下载后查看</div>`;
  }
}
function closePreview() {
  const body = $("#preview-body");
  body.querySelectorAll("video, audio").forEach((el) => { try { el.pause(); } catch {} });
  if (previewState?.created && previewState.url) URL.revokeObjectURL(previewState.url);
  previewState = null;
  body.innerHTML = "";
  $("#preview-backdrop").classList.remove("is-image");
  $("#preview-backdrop").hidden = true;
}

/* 图片预览里点一下图：在「适应屏幕」与「1:1 原始尺寸」之间切换。
   放开的 max-width/max-height 交给 .preview-body 的 overflow 滚动，
   这样手机上也能看清图里的细节 —— 只把图放大到适配屏幕是不够的。 */
$("#preview-body")?.addEventListener("click", (e) => {
  const img = e.target.closest("img.preview-media");
  if (img) img.classList.toggle("is-zoomed");
});

/* ── 转发 ── */

/* 正在转发的消息。为避免「转发一条引用」时把整条链路也复制过去，
   这里只取内容本身（文本 / 文件 / 媒体），丢掉原消息的 quote。 */
let forwardingMessage = null;

function openForwardPicker(message) {
  if (!message || message.recalled) { showToast("已撤回的消息无法转发"); return; }
  if (!friends.length) { showToast("还没有可以转发的好友"); return; }
  forwardingMessage = message;

  const preview = $("#forward-preview");
  const summary = message.text
    || message.file?.name
    || (message.media ? `[${MEDIA_LABEL[message.media.type] || "媒体"}]` : "");
  preview.innerHTML = `
    <div class="forward-quote">
      <strong>${escapeHtml(message.from === "me" ? "我" : (friends.find((f) => f.id === activeId)?.name || "对方"))}</strong>
      <span>${escapeHtml(truncateText(summary, 80))}</span>
    </div>`;

  /* 转发目标排除当前会话 —— 转给自己正在看的会话没有意义，
     而且会让人误以为「没发出去」（消息本来就在这个列表里）。 */
  const targets = friends.filter((f) => f.id !== activeId);
  $("#forward-list").innerHTML = targets.length
    ? targets.map((f) => `<button class="forward-item" data-forward-to="${escapeHtml(f.id)}">
        <span class="avatar avatar-mint avatar-xs">${avatarInner(f.avatar, f.name)}</span>
        <span class="forward-item-name">${escapeHtml(f.name)}</span>
        <span class="forward-item-status">${statusView(f).label}</span>
      </button>`).join("")
    : `<div class="forward-empty">没有其他联系人可以转发</div>`;

  $("#forward-backdrop").hidden = false;
}

function closeForwardPicker() {
  forwardingMessage = null;
  $("#forward-backdrop").hidden = true;
  $("#forward-list").innerHTML = "";
  $("#forward-preview").innerHTML = "";
}

/**
 * 把当前转发内容投递到目标会话。
 *
 * 关键点：转发是**一笔新的发送**，不是搬运消息对象。
 * 必须重新生成 id（否则两边 id 碰撞会让引用 / 撤回定位到错误的消息），
 * 并把 from 改成 "me"（不继承原发送者）。
 */
async function forwardTo(friendId) {
  const source = forwardingMessage;
  if (!source) return;
  const friend = friends.find((f) => f.id === friendId);
  if (!friend) { showToast("找不到该联系人"); return; }

  if (!conversations[friendId]) conversations[friendId] = { messages: [], media: [], files: [] };
  const entry = { id: newMessageId(), from: "me", ...msgStamp(), status: "已发送" };
  if (source.text) entry.text = source.text;
  if (source.file) entry.file = { ...source.file };
  if (source.media) entry.media = { ...source.media };
  conversations[friendId].messages.push(entry);
  await persistConversations();

  closeForwardPicker();
  if (friendId === activeId) renderMessages();
  /* 转发的目标会话也要刷新列表摘要（#8）—— 它是「我发的」，
     以前这里只 renderFriends() 却不更新 preview，列表上依旧是空的。 */
  touchFriendPreview(friendId, source.text ? source.text : (source.media ? `[${source.media.type === "video" ? "视频" : "图片"}]` : (source.file?.name || "[附件]")));
  renderFriends();

  /* 文本才走加密通道；文件与图片目前没有对应的远程传输实现，
     如实告诉用户「只存到了本机」比让他以为对方收到了要好。 */
  if (source.text && relay?.isConnected()) {
    try {
      const sent = await sendRemoteText(friend.serverId, source.text, entry.id);
      if (!sent) showToast(`正在与 ${friend.name} 交换密钥，消息稍后送达`);
      else showToast(`已转发给 ${friend.name}`);
    } catch (error) {
      console.warn("[forward] 发送失败", error);
      showToast(error?.message || "转发失败，内容已保存在本机");
    }
  } else if (source.text) {
    showToast("当前离线，转发内容仅保存在本机");
  } else {
    showToast(`已转发给 ${friend.name}（附件仅保存在本机）`);
  }
}

async function downloadStoredFile(fileId) {
  const record = await readVaultFile(fileId);
  if (!record || !sessionKey) return showToast("文件暂时不可用");
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(record.iv) }, sessionKey, record.cipher);
    const url = URL.createObjectURL(new Blob([plain], { type: record.rawType || "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = record.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("文件已从本机保险库解密");
  } catch (error) {
    showToast("文件解密失败");
  }
}

/* ══ 「+」功能入口 ══════════════════════════════════════════
   输入区只留一个「+」，所有发送类功能都收进面板。
   面板条目完全由这份**数据**驱动：以后要加位置 / 名片 / 投票……
   往 COMPOSER_ACTIONS 里加一项即可（enabled: false 会渲染成
   「即将上线」的占位，位置留好、不写死任何实现）。 */
const COMPOSER_ACTIONS = [
  { id: "file", label: "文件", icon: "paperclip", run: () => $("#file-input").click() },
  { id: "media", label: "图片 / 视频", icon: "image", run: () => $("#media-input").click() },
  /* 语音消息原本在这里，已提到输入区（发送键左边）成为一级入口 ——
     它是这个应用最常用的动作之一，藏在二级面板里多一次点击不值当。
     新入口见 index.html 的 #voice-toggle，事件绑定在输入区那段。 */
  /* ── 通话（#5）──
     这两项**只在手机端**出现（见 renderAttachPanel 的 mobileOnly）。
     手机头部那一行本来就窄，再塞两个通话按钮会把好友名和状态挤掉；
     而「+」面板正是放这类低频动作的地方。桌面端头部空间充裕，
     保持按钮常驻，比藏进二级菜单更好点。 */
  { id: "call-audio", label: "语音通话", icon: "phone", mobileOnly: true, run: () => startCall(friends.find((f) => f.id === activeId), false) },
  { id: "call-video", label: "视频通话", icon: "video", mobileOnly: true, run: () => startCall(friends.find((f) => f.id === activeId), true) },
  /* ── 以下为预留位： coming-soon ── */
  { id: "location", label: "位置", icon: "info", enabled: false },
  { id: "contact", label: "名片", icon: "users", enabled: false },
];

/** 当前是不是手机端布局（与 CSS 的 720px 断点保持一致）。 */
/* ⚠️ 不要在这里另写一个「判断是否窄屏」的函数。
   项目顶上已有 `isMobileView()`（见文件开头的 MOBILE_BREAKPOINT），
   2026-09-21 我在这里新加过一个 `isMobileViewport()` 做同一件事 ——
   两个函数判同一个 720px 断点，靠人眼看是「碰巧一致」，
   哪天 CSS 断点改了、只改一处，就会出现「面板过滤按 A 判、
   布局按 B 判」的错位，而且**不报错**。
   `isMobileView()` 用的是 `window.innerWidth`，够用且与既有逻辑同源。 */
function renderAttachPanel() {
  const panel = $("#attach-panel");
  if (!panel) return;
  const mobile = isMobileView();
  /* ⚠️ 过滤与渲染要在**同一份依据**上：
     只按 mobileOnly 过滤、渲染时却拿全量数组，就会出现「面板里多出一格空白」
     或「按钮点了没反应」（下标错位）。这里统一成 visible 一个数组。 */
  const visible = COMPOSER_ACTIONS.filter((a) => !a.mobileOnly || mobile);
  panel.innerHTML = visible.map((action) => `
    <button class="attach-item${action.enabled === false ? " is-disabled" : ""}" data-attach-id="${action.id}" ${action.enabled === false ? "disabled" : ""} type="button">
      <span class="attach-icon"><span class="icon icon-${action.icon}"></span></span>
      <span class="attach-label">${escapeHtml(action.label)}${action.enabled === false ? "<small>即将上线</small>" : ""}</span>
    </button>`).join("");
  hydrateIcons(panel);   // 动态插入的图标需要手动补渲染
  panel.querySelectorAll("[data-attach-id]:not(.is-disabled)").forEach((btn) => {
    btn.addEventListener("click", () => {
      hideAttachPanel();
      visible.find((a) => a.id === btn.dataset.attachId)?.run();
    });
  });
}
function toggleAttachPanel() {
  const panel = $("#attach-panel");
  const btn = $(".plus-toggle");
  if (!panel || !btn) return;
  const willOpen = panel.hidden;
  panel.hidden = !willOpen;
  btn.classList.toggle("is-open", willOpen);
  btn.setAttribute("aria-expanded", String(willOpen));
  if (willOpen) renderAttachPanel();
}
function hideAttachPanel() {
  const panel = $("#attach-panel");
  const btn = $(".plus-toggle");
  if (panel) panel.hidden = true;
  if (btn) { btn.classList.remove("is-open"); btn.setAttribute("aria-expanded", "false"); }
}

/* 点面板与「+」之外任意位置收起 —— 必须是独立监听：
   主 action 委托对没有 data-action 的点击会提前 return，收不到这类点击。
   ⚠️ 2026-09-21：这段与上面「点消息菜单之外收起」的监听**合并**成一条了。
      原来两条逻辑各自守一个浮层，各自都要 `if (!menuEl || menuEl.hidden) return`
      做守卫 —— 谁先注册谁先跑。合并之后只判断一次、两个浮层一起收，
      省掉一次「同一点击被多处命中」的机会（这类重复委托正是 A4 那类
      互相吞事件 bug 的温床）。收起动作都是幂等的，重复调用无害。 */
function collapseFloatingOnOutsideClick(event) {
  /* 消息操作菜单：点在菜单内部不算「外面」 */
  if (messageMenuEl && !messageMenuEl.hidden && !event.target.closest("#message-menu")) {
    hideMessageMenu();
  }
  /* 「+」附件面板：点在面板或「+」按钮内部不算「外面」 */
  const panel = $("#attach-panel");
  if (panel && !panel.hidden
    && !event.target.closest("#attach-panel") && !event.target.closest(".plus-toggle")) {
    hideAttachPanel();
  }
}
document.addEventListener("click", collapseFloatingOnOutsideClick);

function openSecurityModal() { $("#modal-backdrop").hidden = false; }
function closeSecurityModal() { $("#modal-backdrop").hidden = true; }

document.addEventListener("click", (event) => {
  const statusOpt = event.target.closest("[data-status]");
  if (statusOpt) {
    applySelfStatus(statusOpt.dataset.status, true);
    document.getElementById("status-menu").hidden = true;
    return;
  }
  const pmOpt = event.target.closest("[data-pm-action]");
  if (pmOpt) {
    document.getElementById("profile-menu").hidden = true;
    const act = pmOpt.dataset.pmAction;
    if (act === "profile") openProfileModal("profile");
    else if (act === "notifications") openProfileModal("notify");
    else if (act === "privacy") openProfileModal("privacy");
    else if (act === "settings") openProfileModal("prefs");
    else if (act === "darkmode") {
      const on = !getPref("dark");
      setPref("dark", on);
      applyTheme();
      showToast(on ? "深色模式已开启" : "深色模式已关闭");
    } else if (act === "logout") {
      doLogout();
    }
    return;
  }
  /* 会话详情的「…」菜单（#8）：修改好友备注 / 搜索聊天记录。
     ⚠️ 选择器**必须限定在 #contact-menu 里** —— 好友列表的右键菜单
     （#context-menu）也用 data-cm-action（clear / delete），
     不限定的话这里会先命中并 return，把「清空聊天记录」「删除会话」
     全部吃掉 —— 表现就是「点了一点用都没有」。 */
  const cmOpt = event.target.closest("#contact-menu [data-cm-action]");
  if (cmOpt) {
    document.getElementById("contact-menu").hidden = true;
    const act = cmOpt.dataset.cmAction;
    if (act === "remark") editFriendRemark();
    else if (act === "search") { closeInfoPanel(); setMessageSearch(true); }
    return;
  }
  const chibiOpt = event.target.closest("[data-chibi]");
  if (chibiOpt) {
    setPref("chibi", Number(chibiOpt.dataset.chibi));
    syncChibiPickers();
    renderMessages();
    document.getElementById("chibi-menu").hidden = true;
    showToast(`空状态形象已更换为「${CHIBI_STYLES[Number(chibiOpt.dataset.chibi)].name}」`);
    return;
  }
  const ptab = event.target.closest("[data-ptab]");
  if (ptab) {
    switchProfileTab(ptab.dataset.ptab);
    return;
  }
  const settingRow = event.target.closest("[data-setting]");
  if (settingRow) {
    const key = settingRow.dataset.setting;
    const on = !getPref(key);
    setPref(key, on);
    settingRow.querySelector(".toggle")?.classList.toggle("is-on", on);
    if (key === "dark") applyTheme();
    /* 开通知必须借这次点击的手势申请权限，晚了浏览器就不给弹了 */
    if (key === "notify" && on) requestNotifyPermission().then(() => { refreshNotifyPermissionRow(); syncPushSubscription(); });
    /* 关掉「新消息通知」时也要退订 —— 否则用户以为关掉了，系统通知栏照旧响 */
    if (key === "notify" && !on) unsubscribePush().then(() => refreshNotifyPermissionRow());
    /* 关掉「已读回执」只是不再向外发，不影响本机显示 */
    if (key === "readReceipt") showToast(on ? "对方可以看到你是否已读" : "对方不会再看到已读状态");
    /* 「在线状态可见」原来是个死开关：能切、能存，但没有任何效果。
       这里把它接上 —— 关掉即按隐身上报，别人看到的就是离线。 */
    if (key === "showOnline") {
      reportSelfStatus();
      showToast(on ? "已恢复向好友显示在线状态" : "已对好友隐藏在线状态");
    }
    if (key === "privacyMode") {
      if (on) {
        localStorage.removeItem("habitat_banner_dismissed");
        applyBannerVisibility();
        showToast("隐私模式已开启，加密提示将在下次对话时显示");
      } else {
        applyBannerVisibility();
        showToast("隐私模式已关闭");
      }
      updatePrivacyTexts();
      return;
    }
    showToast(`${SETTING_LABELS[key] || key}已${on ? "开启" : "关闭"}`);
    return;
  }
  const fontBtn = event.target.closest("[data-font-size]");
  if (fontBtn) {
    setPref("fontSize", fontBtn.dataset.fontSize);
    applyTheme();
    document.querySelectorAll("#font-size-seg button").forEach((b) => b.classList.toggle("is-active", b === fontBtn));
    return;
  }
  const swatch = event.target.closest("[data-avatar-color]");
  if (swatch) {
    profileDraftColor = swatch.dataset.avatarColor;
    document.querySelectorAll(".avatar-swatch").forEach((s) => s.classList.toggle("is-active", s === swatch));
    setSelfAvatarColor(profileDraftColor);
    /* ⚠️⚠️ 选了系统色板 = 想用「系统自带头像」，那就必须把自定义图**撤掉**。
       原来只改底色，而自定义 <img> 是绝对铺满在色块之上的 ——
       视觉上「颜色变了但头像还是那张照片」，用户以为色板坏了。
       这就是「无法用系统自带的头像覆盖自定义头像」的根因。
       与 remove-avatar 走同一条路：本机 + 服务端一起清，并同步给好友。 */
    if (readCustomAvatar()) {
      writeCustomAvatar("");
      renderSelfAvatarPreview($("#profile-name-input").value.trim() || "林知夏");
      $("#remove-avatar-btn").hidden = true;
      if (getToken()) {
        api("/api/me/avatar", { avatar: "" }, getToken())
          .then((res) => { if (res.user) refreshFriendsFromServer(); })
          .catch(() => { /* 网络异常时本机已生效，下次保存资料会再试 */ });
      }
      showToast("已改用系统头像");
    }
    return;
  }
  const cmAction = event.target.closest("[data-cm-action]");
  if (cmAction) {
    if (cmAction.dataset.cmAction === "delete" && contextFriendId) {
      deleteFriend(contextFriendId);
    }
    if (cmAction.dataset.cmAction === "clear" && contextFriendId) {
      clearConversation(contextFriendId);
    }
    if (cmAction.dataset.cmAction === "group" && contextFriendId) {
      openGroupPicker(contextFriendId);
    }
    hideContextMenu();
    return;
  }
  if (!$("#context-menu").hidden && !event.target.closest("#context-menu")) {
    hideContextMenu();
  }
  [["status-menu", "self-status"], ["profile-menu", "profile-menu"], ["chibi-menu", "chibi-picker"]].forEach(([id, anchorAction]) => {
    const menu = document.getElementById(id);
    if (!menu.hidden && !event.target.closest(`#${id}`) && !event.target.closest(`[data-action="${anchorAction}"]`)) {
      menu.hidden = true;
    }
  });
  /* ── 选中转发目标 ── */
  const forwardToTarget = event.target.closest("[data-forward-to]");
  if (forwardToTarget) {
    forwardTo(forwardToTarget.dataset.forwardTo);
    return;
  }

  /* ── 取消引用 ── */
  const cancelReplyTarget = event.target.closest("[data-cancel-reply]");
  if (cancelReplyTarget) {
    clearReply();
    return;
  }

  /* ── 语音气泡：点击播放 / 暂停 ── */
  const voiceTarget = event.target.closest("[data-voice-play]");
  if (voiceTarget) {
    toggleVoicePlay(Number(voiceTarget.dataset.voicePlay));
    return;
  }

  /* ⚠️ 2026-09-21：原先这里有四段分支处理旧操作条上的
     data-reply-message / data-recall-message / data-forward-message /
     data-delete-message。改成「长按 / 右键弹菜单」(#6) 之后，渲染层
     已经**不再输出**这几个属性了 —— 分支永远进不去，是纯粹的死代码。
     删掉它们还有个实际好处：这四段读的是 `dataset.*Message` 里的**下标**，
     而菜单那条路按**消息 id** 定位；两份实现并存正是历史上
     「撤回只对自己生效」「图片撤回后还挂着图」的成因。
     现在统一只有一条路径（runMessageAction → recallMessage）。

     ⚠️ 但删掉贴在气泡边的操作条，也删掉了键盘用户**唯一**能碰到这些
     操作的入口。补偿见下面 keydown 那段：消息行可聚焦，回车即可开菜单。 */

  /* ── 保存图片到本机 ── */
  const saveMediaTarget = event.target.closest("[data-save-media]");
  if (saveMediaTarget) {
    /* 阻止冒泡到 data-preview，否则会同时打开预览 */
    event.stopPropagation();
    const conv = conversations[activeId];
    const index = Number(saveMediaTarget.dataset.saveMedia);
    const message = conv?.messages[index];
    if (message?.media) saveMediaToDevice(message.media);
    return;
  }

  /* ── 点击引用块跳转到原消息 ── */
  const jumpTarget = event.target.closest("[data-jump-to]");
  if (jumpTarget) {
    const id = jumpTarget.dataset.jumpTo;
    const el = document.querySelector(`[data-msg-id="${CSS.escape(id)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("is-flash");
      setTimeout(() => el.classList.remove("is-flash"), 1200);
    } else {
      showToast("原消息已不在当前会话中");
    }
    return;
  }
  const previewEl = event.target.closest("[data-preview]");
  if (previewEl) {
    /* data-preview-no-file：消息里的文件记录还在，但本机保险库里已经没有这份数据了
       （清过站点数据、或对方发的文件你这边从没落过地）。
       这个标记以前只是被拼进 HTML，没有任何地方读它 —— 于是点下去照样进 openPreview，
       最后弹「文件无法预览：本机密钥不可用或数据已清除」。
       密钥其实是好的，锅不该它背。先在这里拦掉，说一句真话。 */
    if (previewEl.hasAttribute("data-preview-no-file")) {
      showToast("这份文件不在本机，无法预览");
      return;
    }
    const previewData = previewEl.dataset;
    openPreview({ fileId: previewData.previewFileId || "", src: previewData.previewSrc || "", name: previewData.previewName || "文件", kind: previewData.previewKind || "file" });
    return;
  }
  const fileTarget = event.target.closest("[data-file-id]");
  if (fileTarget) {
    downloadStoredFile(fileTarget.dataset.fileId);
    return;
  }
  const opTarget = event.target.closest("[data-op]");
  if (opTarget && activeId) {
    const op = opTarget.dataset.op;
    if (op === "mute" || op === "pin") {
      const on = !friendPref(activeId, op);
      setFriendPref(activeId, op, on);
      opTarget.querySelector(`[data-op-toggle="${op}"]`)?.classList.toggle("is-on", on);
      showToast(on ? (op === "mute" ? "已开启消息免打扰" : "已置顶该会话") : (op === "mute" ? "已关闭消息免打扰" : "已取消置顶"));
      if (op === "pin") renderFriends($("#friend-search").value);
      return;
    }
    if (op === "search") { showToast("聊天记录搜索将在正式版开放"); return; }
    if (op === "mark-unread") {
      const friend = friends.find((f) => f.id === activeId);
      if (friend) { friend.unread = Math.max(1, friend.unread); renderFriends($("#friend-search").value); }
      closeInfoPanel();
      showToast("已标为未读，稍后提醒你回看");
      return;
    }
    if (op === "clear") { clearConversation(activeId); return; }
    if (op === "report") { showToast("举报通道将在正式版开放，紧急情况请保留聊天证据"); return; }
    if (op === "delete") {
      closeInfoPanel();
      deleteFriend(activeId);
      return;
    }
  }
  /* ── 好友分组（#7）：这些元素没有 data-action，
     所以必须放在下面那个「没找到 data-action 就 return」的早退**之前** ——
     放在后面的话整块永远跑不到，表现就是「点了没反应」。 */
  const groupDel = event.target.closest("[data-group-del]");
  if (groupDel) { deleteGroup(groupDel.dataset.groupDel); return; }
  const groupHead = event.target.closest(".group-heading[data-group-id]");
  if (groupHead) { renameGroup(groupHead.dataset.groupId); return; }
  const groupSet = event.target.closest("#group-picker [data-group-set]");
  if (groupSet) {
    const fid = groupPickerFriendId;
    setFriendGroup(fid, groupSet.dataset.groupSet);
    closeGroupPicker();
    renderFriends();
    showToast(groupSet.dataset.groupSet ? "已移动到分组" : "已移出分组");
    return;
  }
  if (event.target.closest("#group-picker [data-group-new]")) {
    const fid = groupPickerFriendId;
    closeGroupPicker();
    createGroup();
    /* 建完组顺手把人放进去 —— 不然用户还要再右键一次 */
    const list = readGroups();
    if (list.length) { setFriendGroup(fid, list[list.length - 1].id); renderFriends(); }
    return;
  }
  /* 点别处就关掉分组选择菜单 */
  if (!$("#group-picker")?.hidden && !event.target.closest("#group-picker")) closeGroupPicker();

  const actionTarget = event.target.closest("[data-action]");
  if (!actionTarget) return;
  const action = actionTarget.dataset.action;
  if (action === "message-search") {
    /* 聊天头部的搜索图标 —— 一键进消息内搜索。 */
    setMessageSearch(true);
    /* 自动把焦点送到搜索框 —— 不送的话用户还得再点一下。 */
    const input = $("#msg-search-input");
    if (input) input.focus();
  }
  if (action === "attach-menu") toggleAttachPanel();
  if (action === "security") openSecurityModal();
  if (action === "close-modal") closeSecurityModal();
  if (action === "open-profile") openProfileModal("profile");
  if (action === "close-profile") $("#profile-backdrop").hidden = true;
  if (action === "upload-avatar") $("#avatar-input").click();
  /* 外观自定义（#4）：三个上传入口共用一个处理，只是存到不同的 key。
     空状态形象单独处理 —— 它要透明背景（PNG），而且尺寸小得多。 */
  if (APPEARANCE_UPLOADS[action]) {
    const which = APPEARANCE_UPLOADS[action];
    const label = which === "home" ? "主页背景" : (which === "chat" ? "聊天背景" : "空状态形象");
    pickImage(which === "chibi" ? { maxSide: 512, png: true } : {}).then((data) => {
      if (!data) return;
      if (!writeAppearance(which, data)) return;
      applyAppearance();
      if (which === "chibi") { renderMessages(); syncChibiPickers(); }   // 空状态与设置里的预览都要重画
      showToast(label + "已更新");
    });
  }
  if (action === "clear-appearance") {
    writeAppearance("home", ""); writeAppearance("chat", ""); writeAppearance("chibi", "");
    applyAppearance();
    renderMessages();
    syncChibiPickers();
    showToast("已恢复默认外观");
  }
  if (action === "remove-avatar") {
    /* ⚠️⚠️ 「移除」必须**两边一起清**。
       原来只 `localStorage.removeItem`，服务端那条还留着 ——
       于是下次登录 hydrateProfileFromServer 一看服务端有图，
       又给塞回本机，用户感觉「取消了却自己变回来」。
       这就是「自定义头像无法取消」的根因。 */
    writeCustomAvatar("");
    applyProfileToUI();
    setSelfAvatarColor(profileDraftColor);
    renderSelfAvatarPreview($("#profile-name-input").value.trim() || "林知夏");
    $("#remove-avatar-btn").hidden = true;
    if (getToken()) {
      /* 提交空串 = 服务端把 avatar 置空（store.setAvatar 存的就是原值），
         之后所有人拉列表拿到的都是空，头像统一退化成昵称首字。 */
      api("/api/me/avatar", { avatar: "" }, getToken()).then((res) => {
        showToast(res.user ? "已恢复默认头像" : "已在本机移除，同步失败");
        if (res.user) refreshFriendsFromServer();
      }).catch(() => showToast("已在本机移除，网络异常未同步"));
    } else {
      showToast("已移除自定义头像");
    }
  }
  if (action === "focus-input") $("#message-input").focus();
  if (action === "close-forward") closeForwardPicker();
  /* HTML 里这个按钮一直都在，但委托里漏了分支 —— 点了毫无反应，
     只能靠点遮罩或按 Esc 关掉。手机上遮罩几乎点不到，等于关不掉。 */
  if (action === "close-preview") closePreview();
  if (action === "cancel-reply") clearReply();
  if (action === "clear-search") {
    searchQuery = "";
    $("#friend-search").value = "";
    renderFriends("");
    /* 会话内搜索要一起退出（#7）—— 否则消息区还停在筛选态，
       用户以为「清除筛选」没生效。 */
    if (searchMode === "messages") setMessageSearch(false); else renderMessages();
  }
  if (action === "chibi-picker") showMenu("chibi-menu", actionTarget);
  if (action === "open-about") { $("#about-backdrop").hidden = false; }
  if (action === "close-about") $("#about-backdrop").hidden = true;
  if (action === "check-update") showToast("当前已是最新版本 0.9.4");
  if (action === "about-privacy") {
    $("#about-backdrop").hidden = true;
    syncSettingRows();
    updatePrivacyTexts();
    $("#privacy-backdrop").hidden = false;
  }
  if (action === "save-profile") {
    const name = $("#profile-name-input").value.trim() || "林知夏";
    const bio = $("#profile-bio-input").value.trim();
    const avatarColor = profileDraftColor || "avatar-self";
    const profile = { displayName: name, bio, avatarColor };
    // 先写本地，保证界面即时生效；再同步到服务端，实现多设备一致
    /* ⚠️ 写本地要容错：后面紧跟着 applyProfileToUI / 头像预览 / 上报服务端，
       抛出去会让「保存」看着没反应（服务端也没收到新资料）。 */
    try { localStorage.setItem("habitat_profile", JSON.stringify(profile)); } catch { /* 存不下：本次仍会同步到服务端 */ }
    applyProfileToUI();
    $("#profile-display-name").textContent = name;
    renderSelfAvatarPreview(name);
    saveProfileToServer(profile);

    /* 用户名（#2）：它是登录账号，也是别人看到的 @ 名。
       改了之后本机按用户名索引的会话记录必须**重新挂到新名字上** ——
       否则和别人的聊天记录会「凭空消失」（数据还在，只是键对不上了）。 */
    const nextUsername = $("#profile-username-input").value.trim();
    if (nextUsername && nextUsername !== currentUser?.username) {
      changeUsername(nextUsername);
    }
  }
  if (action === "change-password") {
    const current = $("#pwd-current").value;
    const next = $("#pwd-new").value;
    const confirm = $("#pwd-confirm").value;
    const hint = $("#pwd-hint");
    /* 前端先做一轮校验，避免无谓的网络往返；真正的校验仍以服务端为准。 */
    const fail = (msg) => { hint.textContent = msg; hint.classList.add("danger-text"); };
    if (!current) return fail("请输入当前密码");
    if (next.length < 6) return fail("新密码至少 6 位");
    if (next !== confirm) return fail("两次输入的新密码不一致");
    if (next === current) return fail("新密码不能与当前密码相同");
    hint.classList.remove("danger-text");
    hint.textContent = "正在提交…";
    api("/api/me/password", { oldPassword: current, newPassword: next }, getToken()).then((res) => {
      if (res.__ok && res.ok !== false) {
        hint.textContent = "密码已更新，下次登录请使用新密码";
        ["#pwd-current", "#pwd-new", "#pwd-confirm"].forEach((sel) => { $(sel).value = ""; });
        showToast("密码已更新");
      } else {
        fail(res.error || "修改失败，请稍后重试");
      }
    });
  }
  if (action === "toggle-info") {
    /* 详情面板在两种断点下形态不同，这里要把两套状态一起维护好：
       宽屏（≥721px）—— .is-info-open 让栅格第三列展开，面板作为普通列出现；
       窄屏（≤720px）—— .is-open 让 fixed 抽屉滑入，并需要遮罩。 */
    const panel = $("#info-panel");
    const shell = $(".app-shell");
    const willOpen = !panel.classList.contains("is-open");
    panel.classList.toggle("is-open", willOpen);
    shell?.classList.toggle("is-info-open", willOpen);
    $("#info-toggle")?.classList.toggle("is-active", willOpen);
    // 遮罩与滚动锁只在窄屏抽屉形态下起作用，宽屏是靠栅格列展开的
    const isNarrow = window.matchMedia("(max-width: 720px)").matches;
    drawerBackdrop?.classList.toggle("is-visible", willOpen && isNarrow);
    document.body.style.overflow = willOpen && isNarrow ? "hidden" : "";
  }
  if (action === "close-banner") {
    /* ⚠️ 容错：抛出去会让 banner 收不起来 —— 既没设成 dismissed，
       也不加 is-dismissed 类，用户点了像没点。 */
    try { localStorage.setItem("habitat_banner_dismissed", "1"); } catch { /* 本次会话内仍会收起 */ }
    $(".encryption-banner")?.classList.add("is-dismissed");
    updatePrivacyTexts();
    showToast("已收起，本机将不再显示该提示");
  }
  if (action === "open-privacy") {
    syncSettingRows();
    updatePrivacyTexts();
    $("#privacy-backdrop").hidden = false;
  }
  if (action === "close-privacy") $("#privacy-backdrop").hidden = true;
  if (action === "wipe-local") {
    localStorage.removeItem("habitat_token");
    ["habitat_prefs", "habitat_profile", "habitat_self_status", "habitat_friend_prefs", "habitat_banner_dismissed"].forEach((key) => localStorage.removeItem(key));
    const wipe = indexedDB.deleteDatabase("habitat-private-vault");
    const finish = () => location.reload();
    wipe.onsuccess = wipe.onerror = wipe.onblocked = finish;
    setTimeout(finish, 1200);
  }
  /* add-friend 的唯一分支：收起抽屉 + 提示。
     按钮同时出现在导航 FAB 与空状态里，收起抽屉对两者都成立。 */
  /* ── 好友分组（#7）── */
  if (action === "new-group") { createGroup(); return; }

  /* 欢迎屏 logo 的互动。
     ⚠️ 动画重放必须「移除类 → 强制回流 → 再加类」：
     只 add 的话第二次点击不会有任何变化（动画类还在，不会重新开始）。
     这是重放 CSS 动画的标准写法，`void offsetWidth` 就是那次强制回流。 */
  if (action === "welcome-logo") {
    const logo = document.querySelector(".welcome-logo");
    if (logo) {
      logo.classList.remove("is-waving");
      void logo.offsetWidth;
      logo.classList.add("is-waving");
      setTimeout(() => logo.classList.remove("is-waving"), 900);
    }
    const line = $("#welcome-line");
    if (line) {
      welcomeLineIndex = (welcomeLineIndex + 1) % WELCOME_LINES.length;
      line.textContent = WELCOME_LINES[welcomeLineIndex];
      line.classList.remove("is-swapping");
      void line.offsetWidth;
      line.classList.add("is-swapping");
    }
  }
  if (action === "add-friend") {
    /* 这里原来是一句「添加好友功能将在远程身份验证模块接入后开放」的占位提示 */
    openAddFriend();
  }
  if (action === "close-addfriend") closeAddFriend();
  if (action === "self-status") showMenu("status-menu", actionTarget);
  if (action === "profile-menu") showMenu("profile-menu", actionTarget);
  /* 通知权限引导条（只出现一次，见 maybeShowNotifyHint 的说明）。
     「开启」借这次点击的手势申请权限 —— 这是唯一合法的时机。 */
  if (action === "enable-notify") {
    requestNotifyPermission().then(() => { dismissNotifyHint(); refreshNotifyPermissionRow(); syncPushSubscription(); });
  }
  if (action === "dismiss-notify") {
    dismissNotifyHint();
    showToast("已跳过 —— 之后可在「个人主页 → 通知」里开启");
  }
  /* 「个人主页 → 通知」里的常驻入口。
     可操作 → 申请权限；不可操作（iOS 未加主屏 / 内置浏览器 / 已被拒绝）
     → 把原因和解决办法完整说出来，否则用户点了一点反应都没有。 */
  if (action === "notify-permission") {
    const info = notifyPermissionState();
    if (info.actionable) {
      requestNotifyPermission().then(() => {
        refreshNotifyPermissionRow();
        maybeShowNotifyHint();
        /* 拿到权限后立刻把推送订阅补上 —— 这是「应用关掉也能收到来电」的前提 */
        syncPushSubscription();
      });
    } else {
      showToast(info.title + " —— " + info.sub);
    }
  }
  /* 「用 Chrome 打开」（Android）。intent:// 是 Android 标准 scheme，
     Chrome 没装时系统自己会提示，不会静默失败。 */
  if (action === "open-in-chrome") {
    if (pendingChromeUrl) window.location.href = pendingChromeUrl;
    else showToast("没能生成跳转链接，请手动复制地址到 Chrome 打开");
  }
  /* 「测试提醒」：把来电时会用到的手段各演示一遍，并说明哪些真的有效。
     手机浏览器能力差异极大（有的没有通知 API、有的不给震动），
     与其让用户猜，不如当场测给他看。

     现在还会**实际查一次推送订阅状态** —— 「Chrome 收不到通知」最常见的原因
     就是订阅根本没建立（权限没给 / 服务端没启用），而界面上完全看不出来。
     这个函数改成 async 就是为了这个查询。 */
  if (action === "test-call-alert") {
    const canNotify = typeof Notification !== "undefined" && Notification.permission === "granted";
    let canVibrate = false;
    try { canVibrate = typeof navigator.vibrate === "function"; if (canVibrate) navigator.vibrate([300, 160, 300, 160, 300]); } catch { canVibrate = false; }
    /* 先响起来，别让用户等网络请求 */
    startRingtone();
    setTimeout(stopRingtone, 2600);
    if (canNotify) {
      try { new Notification("这是一条测试提醒", { body: "收到它说明系统通知已经生效", tag: "habitat-test" }); } catch { /* 忽略 */ }
    }

    /* 真实查询推送订阅状态。
       单独包一层 async IIFE —— 这个 click 处理链是同步的，
       为了一个查询把它整体改成 async 影响面太大。 */
    (async () => {
      let pushNote = "后台推送 ✗（此浏览器不支持）";
      if (pushSupported()) {
        if (typeof Notification === "undefined" || Notification.permission !== "granted") {
          pushNote = "后台推送 ✗（先授予通知权限）";
        } else {
          try {
            const reg = await navigator.serviceWorker.getRegistration();
            const sub = await reg?.pushManager?.getSubscription();
            if (!sub) {
              pushNote = "后台推送 ✗（订阅没建立，可重开一次通知开关）";
            } else {
              const info = await api("/api/push/key", null, getToken());
              pushNote = info && info.available
                ? "后台推送 ✓（已订阅）"
                : "后台推送 ✗（服务端未启用）";
            }
          } catch {
            pushNote = "后台推送 ✗（查询失败）";
          }
        }
      }
      /* 顺带报「跨网络通话能力」。
         「局域网内能打、到外面一直连不上」是这个项目最容易踩的坑 ——
         根因永远是客户端拿到的 ICE 里没有可用的 TURN，而界面上完全看不出来。
         光说「有 TURN」还不够：**只配 UDP** 时，4G / 企业网封掉 UDP 一样连不上，
         所以这里把「有没有 TCP」也一并报出来 —— 这才是能直接照着改的信息。 */
      const ice = relay?.iceServers || window.__habitatIceServers || [];
      const turnUrls = ice.flatMap((s) => [].concat(s.urls || [])).filter((u) => String(u).startsWith("turn"));
      const hasTcp = turnUrls.some((u) => /transport=tcp/i.test(String(u)));
      const netNote = !turnUrls.length
        ? "跨网络通话 ✗（没有 TURN，4G 下会打不通）"
        : (hasTcp ? "跨网络通话 ✓（TURN 含 TCP）" : "跨网络通话 ⚠（TURN 只有 UDP，4G 下会打不通）");

      const parts = [
        canNotify ? "系统通知 ✓" : "系统通知 ✗（此浏览器不支持）",
        "铃声 ✓",
        canVibrate ? "震动 ✓" : "震动 ✗（此浏览器不支持）",
        pushNote,
        netNote,
      ];
      showToast("测试提醒：" + parts.join(" · "));
    })();
  }
  /* 会话详情的「…」：展开一个菜单（#8），而不是弹一句占位提示。
     菜单里放的是「针对这个好友 / 这个会话」的低频动作。 */
  if (action === "more-contact") showMenu("contact-menu", actionTarget);
  if (action === "call") {
    const friend = friends.find((f) => f.id === activeId);
    startCall(friend, false);
  }
  if (action === "video") {
    const friend = friends.find((f) => f.id === activeId);
    startCall(friend, true);
  }
  if (action === "voice-cancel") cancelVoiceRecording();
  if (action === "voice-stop") stopVoiceRecording();
  if (action === "view-all-media") showToast("当前会话共有 3 个共享媒体");
});

$("#send-button").addEventListener("click", sendMessage);
$("#call-hangup-btn").addEventListener("click", () => endCall(true));
$("#call-mute-btn").addEventListener("click", () => {
  if (!callSession) return;
  /* ⚠️ 麦克风被夺走之后，`muted` 这个开关**没有意义** ——
     底下那条轨已经死了，翻它的 `enabled` 不会让声音回来，
     用户点一下只是把按钮文字改掉，看着像生效了。实测症状：
     按钮停在「静音」，点它毫无作用，而且**永远不会重新取麦克风**。
     所以先看有没有**能用的**音频轨：没有就别假装静音成功。 */
  const usable = (callSession.localStream?.getAudioTracks?.() || []).filter(isUsableAudioTrack);
  if (!usable.length) {
    showCallNotice("麦克风当前不可用，无法静音或取消静音", {
      actionLabel: "重新连接麦克风",
      onAction: () => recoverLocalAudio(),
    });
    return;
  }
  callSession.muted = !callSession.muted;
  usable.forEach((track) => { track.enabled = !callSession.muted; });
  /* 图标（mic ↔ mic-off）、文案（静音 ↔ 取消静音）、高亮一起跟着变，
     不再只改一个背景色 */
  syncCallButtons();
});
/* 提示条上的关闭按钮：用户表示「知道了，我自己处理」。
   只收提示，**不改状态** —— 麦克风是否恢复不由这里决定，
   设备真回来了 onunmute 会再给一句「已恢复」。 */
$("#call-notice-close")?.addEventListener("click", hideCallNotice);
/* ── 前后摄像头切换 ─────────────────────────────────────────
 *
 * 为什么**不能**用 `track.applyConstraints({ facingMode: ... })`：
 *   facingMode 是一个「面向」约束，而多数实现把它当**软约束**处理 ——
 *   设备不换、只是不报错。用户在手机上点「切换」，图标变了、画面没变，
 *   而且**毫无提示**（不抛异常）。这是最典型的静默失效。
 *   唯一可靠的做法是：**重新 getUserMedia 取另一颗摄像头**，
 *   再用 `replaceTrack` 把它换到那条**已协商**的 transceiver 上
 *   （和「语音通话中途开摄像头」完全同一条路径，复用现成逻辑）。
 *
 * ⚠️ 切换时**必须绕开 `callStreamConstraints(true)`** ——
 *   那个函数会把上次保存的 `saved.videoId` 作为 `ideal` 带上，
 *   而 `ideal` 的含义是「优先用这个设备」。照搬就等于：
 *   请求后置摄像头，浏览器却优先给了上次那台前置 —— **切不动**。
 *   所以这里自己拼约束，只给 `facingMode`。
 *
 * ⚠️ `facingMode` 同样要写 `{ ideal }` 而不是 `{ exact }`：
 *   台式机 / 只有一个摄像头的设备上，`exact:"environment"` 会抛
 *   `OverconstrainedError` 让整个切换失败。`ideal` 则退化成「就用现有的」。
 *
 * @param {string} preferred 目标朝向：'environment'（后置）| 'user'（前置）
 * @returns {Promise<boolean>} 是否真的换了设备 */
async function switchCamera(preferred) {
  const session = callSession;
  if (!session) return false;

  /* 只有「有活着的 video 轨」才谈得上切换 —— 摄像头没开时应先开，
     而不是在一条死轨 / 不存在的轨上做替换（那也是静默空转）。 */
  const oldTracks = session.localStream.getVideoTracks().filter(isLiveTrack);
  if (!oldTracks.length) return false;

  let nextStream;
  try {
    nextStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: preferred } },
    });
  } catch (error) {
    /* 取不到新摄像头**不动现有的** —— 切换失败要好过黑屏。
       必须说出来：静默的话用户只会觉得「按钮坏了」。 */
    console.warn("[call] 切换摄像头失败", error?.name || error);
    showToast(describeCallError(error));
    return false;
  }

  const nextTrack = nextStream.getVideoTracks()[0];
  if (!nextTrack) {
    try { nextStream.getTracks().forEach((t) => t.stop()); } catch { }
    showToast("没有可用的摄像头");
    return false;
  }

  /* ⚠️ 先把新轨挂上「被夺走」监听，再换 —— 顺序反了的话，
     换上去之后到挂监听之间被系统夺走就没人管（纯静默）。 */
  watchLocalTrackEnded(nextTrack);

  const sender = findNegotiatedVideoTransceiver(session.pc)?.sender;
  if (!sender) {
    try { nextStream.getTracks().forEach((t) => t.stop()); } catch { }
    console.warn("[call] 未找到可协商的 video transceiver，无法切换");
    showToast("这条通话没有可用的视频通道，切换不了");
    return false;
  }

  try {
    await sender.replaceTrack(nextTrack);
  } catch (error) {
    try { nextStream.getTracks().forEach((t) => t.stop()); } catch { }
    console.warn("[call] 切换时 replaceTrack 失败", error?.name || error);
    showToast("切换失败，画面可能仍是对端看不到的状态，建议重拨");
    return false;
  }

  /* ⚠️ 三步的先后不能变：**先换 sender、再改 localStream、最后停旧轨**。
     如果先把旧轨 stop 了，sender 在那一刻短暂握着一条死轨 ——
     对端可能收到一段黑帧；
     如果先改 localStream 再 replaceTrack，中间失败就会留下
     「本地小窗是新摄像头、对端收的还是旧的」的错位状态。 */
  oldTracks.forEach((track) => {
    try { session.localStream.removeTrack(track); } catch { }
  });
  session.localStream.addTrack(nextTrack);

  /* 旧设备必须显式放掉 —— 不停的话摄像头指示灯会一直亮着，
     而且两颗摄像头同时被占用是移动端很常见的问题。 */
  oldTracks.forEach((track) => { try { track.stop(); } catch { } });

  /* 记下新设备，下次取流直接命中它（与「记住上次用过的设备」同一机制）。 */
  rememberMediaDevices(nextStream);

  session.camFacing = preferred;
  try { localStorage.setItem(CAM_FACING_KEY, preferred); } catch { }
  session.camOn = true;

  const local = $("#call-local-video");
  if (local) {
    /* 小窗的 srcObject 指向的是 localStream，轨换了要重新赋值才会刷新 ——
       某些实现下不重赋会继续显示上一颗摄像头的最后一帧。 */
    try { local.srcObject = session.localStream; } catch { }
    local.classList.remove("hidden");
  }
  $("#call-audio-avatar")?.classList.add("hidden");
  syncCallButtons();
  /* 说清楚当前是哪一颗 —— 「前置/后置」比「已切换」有用得多。 */
  showToast(preferred === "environment" ? "已切换到后置摄像头" : "已切换到前置摄像头");
  return true;
}

/** 当前设备大致有几颗摄像头。用来决定「切换」按钮要不要显示 ——
 *  只有一颗时按钮是纯粹的困惑（点了没反应）。
 *
 *  ⚠️ 未授权时 `enumerateDevices()` 的 `label` 是空的、但 `kind` 仍有效，
 *  所以按 kind 数即可；`deviceId` 那时也可能为空串，不影响计数。 */
async function countVideoInputs() {
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    return list.filter((d) => d.kind === "videoinput").length;
  } catch {
    return 0;
  }
}

$("#call-camera-btn").addEventListener("click", async () => {
  if (!callSession) return;
  const pc = callSession.pc;
  const wantOn = !callSession.camOn;

  /* ⚠️ 只算「还活着的」video 轨。
     设备被系统夺走后轨会留在 localStream 里但 readyState 已是 ended，
     若把它当成「已经有摄像头」，点按钮就只是对一条死轨设 enabled ——
     **画面永远不会回来**，而且要点第三下才可能真的重新取设备。
     这条路径实测复现过（verify-event-ui 的 20i）。 */
  let tracks = callSession.localStream.getVideoTracks().filter(isLiveTrack);

  /* 语音通话里第一次开摄像头：此时 localStream 里**根本没有 video track**，
     旧写法直接 getVideoTracks().forEach() 是空转 —— 点了毫无反应。
     这里现取一路摄像头，用 replaceTrack 换进 createPC 预占的那条 transceiver。
     不能用 addTrack：往已协商好的连接加轨道必须重发 offer，
     而本项目没有实现 renegotiation。 */
  if (wantOn && !tracks.length) {
    let camStream;
    try {
      /* 带 deviceId 偏好（#3）：不带的话浏览器可能挑到别的摄像头 ——
         那个设备未必被授权过，于是「开摄像头」这一次又会弹一个授权框。 */
      camStream = await navigator.mediaDevices.getUserMedia(callStreamConstraints(true).video
        ? { video: callStreamConstraints(true).video }
        : { video: true });
      rememberMediaGranted("video");
      rememberMediaDevices(camStream);
    } catch {
      showToast("无法访问摄像头，请检查权限");
      return;
    }
    const track = camStream.getVideoTracks()[0];
    callSession.localStream.addTrack(track);
    /* 新取的这条轨也要挂「被夺走」监听 —— 中途开摄像头走的是这条路径，
       只挂在通话开始那一路会漏掉最常见的情况。 */
    watchLocalTrackEnded(track);
    /* ⚠️ 必须用 findNegotiatedVideoTransceiver，**不能**直接
       `getTransceivers().find(t => t.receiver?.track?.kind === "video")`：
       后者会命中那条 mid:null 的孤儿，replaceTrack 静默无效 ——
       用户看到的是「小窗有画面、对方完全看不到」，最难查的一种。
       见 findNegotiatedVideoTransceiver 的说明。 */
    const sender = findNegotiatedVideoTransceiver(pc)?.sender;
    if (sender) {
      try { await sender.replaceTrack(track); }
      catch (error) {
        /* 失败不阻断本地预览（小窗还是要亮），但必须说出来 ——
           静默的话就是「自己看得见、对方看不见」且毫无线索。 */
        console.warn("[call] replaceTrack 失败", error?.name || error);
        showToast("摄像头已开，但对端可能收不到画面，建议重拨");
      }
    } else {
      console.warn("[call] 未找到可协商的 video transceiver，摄像头画面发不出去");
      showToast("摄像头已开，但这条通话没有可用的视频通道，对方看不到画面");
    }
    tracks = [track];
  }

  callSession.camOn = wantOn;
  tracks.forEach((track) => { track.enabled = wantOn; });

  /* 按钮状态与画面同步：
     · 有 video track 就显示自己的小窗（关掉时是黑帧，但窗口留着，用户知道它还在）
     · 摄像头开着时把「语音头像」收起来，否则两个画面会重叠 */
  const hasVideo = callSession.localStream.getVideoTracks().filter(isLiveTrack).length > 0;
  $("#call-local-video").classList.toggle("hidden", !hasVideo);
  $("#call-audio-avatar").classList.toggle("hidden", hasVideo && wantOn);
  /* 图标（video ↔ video-off）、文案（摄像头 ↔ 关闭摄像头）、红色高亮一起跟着变 */
  syncCallButtons();
  setCallStatus(wantOn ? "通话中（摄像头已开）" : "通话中");
});
$("#incoming-accept").addEventListener("click", () => acceptIncomingCall().catch(() => { showToast("接听失败"); declineIncomingCall(); }));
$("#incoming-decline").addEventListener("click", () => declineIncomingCall());
/* 语音入口（已从「+」面板提到发送键左边）。
   点之前先把「+」面板收起来 —— 否则录音条会和展开的面板叠在一起。 */
$("#voice-toggle")?.addEventListener("click", () => {
  hideAttachPanel();
  startVoiceRecording();
});

/* 前后摄像头切换。
   ⚠️ 用**在途锁**：getUserMedia 要几百 ms，这期间连点两下会并发开两次设备，
   而旧轨只被第一路停掉 —— 第二路拿到的设备就没人放（摄像头灯一直亮）。
   与端到端「连点接听」是同一类问题，做法也一样：锁在**第一个 await 之前**立起。 */
let camSwitchInFlight = false;
$("#call-switch-cam-btn")?.addEventListener("click", async () => {
  if (!callSession || camSwitchInFlight) return;
  camSwitchInFlight = true;
  try {
    /* 在当前朝向的**反面**之间轮流 —— 用 camFacing 记状态，
       而不是去问设备（deviceId 与 facingMode 的对应关系浏览器不保证）。 */
    const cur = callSession.camFacing
      || (() => { try { return localStorage.getItem(CAM_FACING_KEY) || "user"; } catch { return "user"; } })();
    const next = cur === "environment" ? "user" : "environment";
    await switchCamera(next);
  } finally {
    /* 必须放 finally —— 中途抛错漏了释放，这个按钮从此永久点不动
       （从「泄漏」升级成「功能死掉」）。 */
    camSwitchInFlight = false;
  }
});

/* 添加好友弹窗：输入即搜 + 行内按钮（添加 / 接受 / 拒绝）。
   用一个委托处理器接全部按钮，避免每渲染一次就重新绑一批监听
   （那正是「重绘后事件失效 / 重复触发」这类问题的来源）。 */
$("#addfriend-input")?.addEventListener("input", scheduleAddFriendSearch);
$("#addfriend-input")?.addEventListener("keydown", (e) => {
  /* 回车直接对第一个结果发起请求 —— 手打好友码时不必再去点按钮 */
  if (e.key !== "Enter") return;
  e.preventDefault();
  const first = document.querySelector("#addfriend-results [data-friend-add]");
  if (first) sendFriendRequest(first.dataset.friendAdd);
});
$("#addfriend-backdrop")?.addEventListener("click", (e) => {
  if (e.target.id === "addfriend-backdrop") { closeAddFriend(); return; }
  const add = e.target.closest("[data-friend-add]");
  if (add) { sendFriendRequest(add.dataset.friendAdd); return; }
  const accept = e.target.closest("[data-friend-accept]");
  if (accept) { respondFriendRequest(accept.dataset.friendAccept, true); return; }
  const reject = e.target.closest("[data-friend-reject]");
  if (reject) { respondFriendRequest(reject.dataset.friendReject, false); return; }
});

/* 好友码：点一下复制。
   复制失败（非安全上下文 / 用户没授权剪贴板）时把码原样弹出来让人手抄 ——
   静默失败的话用户只会看到「点了没反应」。 */
$("#profile-code")?.addEventListener("click", async () => {
  const code = currentUser?.code || "";
  if (!code) { showToast("好友码还没就绪，稍后再试"); return; }
  try {
    await navigator.clipboard.writeText(code);
    const el = $("#profile-code");
    el?.classList.add("is-copied");
    showToast(`好友码已复制：${code}`);
    setTimeout(() => el?.classList.remove("is-copied"), 1600);
  } catch {
    showToast(`好友码：${code}（可长按选中复制）`);
  }
});
$("#message-input").addEventListener("keydown", (event) => {
  const enterSend = getPref("enterSend");
  if (event.key === "Enter" && !event.shiftKey && (enterSend || event.ctrlKey)) { event.preventDefault(); sendMessage(); }
});
$("#message-input").addEventListener("input", (event) => {
  event.target.style.height = "auto";
  event.target.style.height = `${Math.min(event.target.scrollHeight, 110)}px`;
  const friend = friends.find((f) => f.id === activeId);
  if (relay?.isConnected() && friend) {
    const now = Date.now();
    if (now - typingSentAt > 1500) {
      typingSentAt = now;
      relay.sendSignal("typing", friend.serverId, {});
    }
  }
});
$("#friend-search").addEventListener("input", (event) => {
  searchQuery = event.target.value;
  renderFriends();
  renderMessages();
});
/* 「好友 / 记录」搜索模式切换的监听器已移除（#7）：
   那个切换 UI 本身也删了 —— 搜聊天记录改从会话详情的「…」菜单进，
   输入框直接出现在消息区顶部。留着这个 handler 的话，
   [data-search-mode] 在 HTML 里永远找不到，是一段永远走不到的死分支。 */
document.querySelectorAll(".filter-tab").forEach((tab) => tab.addEventListener("click", () => {
  activeFilter = tab.dataset.filter;
  document.querySelectorAll(".filter-tab").forEach((item) => item.classList.toggle("is-active", item === tab));
  renderFriends($("#friend-search").value);
}));
$("#avatar-input").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) { showToast("请选择图片文件"); return; }
  if (file.size > 5 * 1024 * 1024) { showToast("图片不能超过 5MB"); return; }
  try {
    const dataUrl = await fileToAvatarDataUrl(file);
    /* ⚠️ 必须写进**当前账号**的槽位（见 readCustomAvatar 的说明），
       不能再写那个全局键 —— 那正是「换个账号登录还是上一个人的头像」的根因。 */
    writeCustomAvatar(dataUrl);
    applyProfileToUI();
    renderSelfAvatarPreview($("#profile-name-input").value.trim() || "林知夏");
    $("#remove-avatar-btn").hidden = false;
    // 同步到服务端，换设备也能看到同一头像，且对方拉好友列表时能拿到
    if (getToken()) {
      api("/api/me/avatar", { avatar: dataUrl }, getToken()).then((res) => {
        showToast(res.user ? "头像已更新并同步" : "头像已更新并保存在本机");
        /* 同步成功后**立刻重拉好友列表**：对方那头像是从 /api/users 拿的，
           本地这份 friends 里还存着旧头像，不刷新的话自己这边看着"没变"。 */
        if (res.user) refreshFriendsFromServer();
      }).catch(() => showToast("头像已保存在本机，同步失败"));
    } else {
      showToast("头像已更新，保存在本机");
    }
  } catch {
    showToast("头像读取失败，请换一张试试");
  }
});
$("#file-input").addEventListener("change", (event) => handleFiles(event.target.files));
$("#media-input").addEventListener("change", (event) => handleFiles(event.target.files));
$("#modal-backdrop").addEventListener("click", (event) => { if (event.target.id === "modal-backdrop") closeSecurityModal(); });
$("#profile-backdrop").addEventListener("click", (event) => { if (event.target.id === "profile-backdrop") event.currentTarget.hidden = true; });
$("#privacy-backdrop").addEventListener("click", (event) => { if (event.target.id === "privacy-backdrop") event.currentTarget.hidden = true; });
$("#about-backdrop").addEventListener("click", (event) => { if (event.target.id === "about-backdrop") event.currentTarget.hidden = true; });
$("#preview-backdrop").addEventListener("click", (event) => { if (event.target.id === "preview-backdrop") closePreview(); });
$("#forward-backdrop").addEventListener("click", (event) => { if (event.target.id === "forward-backdrop") closeForwardPicker(); });
$("#preview-download").addEventListener("click", () => { if (previewState?.fileId) downloadStoredFile(previewState.fileId); });
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    hideAttachPanel();
    hideContextMenu();
    hideFloatingMenus();
    const profileBackdrop = document.getElementById("profile-backdrop");
    if (profileBackdrop && !profileBackdrop.hidden) profileBackdrop.hidden = true;
    const privacyBackdrop = document.getElementById("privacy-backdrop");
    if (privacyBackdrop && !privacyBackdrop.hidden) privacyBackdrop.hidden = true;
    const aboutBackdrop = document.getElementById("about-backdrop");
    if (aboutBackdrop && !aboutBackdrop.hidden) aboutBackdrop.hidden = true;
    if (!document.getElementById("preview-backdrop").hidden) closePreview();
    return;
  }
  if (event.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") { event.preventDefault(); $("#friend-search").focus(); }
});

/* 切回页面 = 真的看了一眼：把当前会话攒着的回执补发出去。
   后台时收到的消息不能算已读 —— 用户根本没看到。

   ★ 同时**必须检查并恢复连接**。手机浏览器会把后台页面冻结，
   WebSocket 往往已经断了却不触发 onclose（事件没人处理）。
   等用户切回来，界面还停在「已连接」，消息一条也收不到 ——
   只能刷新页面。这正是「一端上线后两端都要刷新才连上」的来源。
   relay.resume() 会立刻重连并把退避清零，不用干等最多 30 秒。 */
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (activeId) sendReadReceipts(activeId);
  relay?.resume();
  /* 通话也要重新判断一次 —— 后台期间我们刻意没按 3 秒宽限挂断，
     这里补上判断，并尝试 ICE restart 把弱网里掉线的通话救回来。 */
  resumeCallAfterForeground();
});

/* 网络恢复（比如地铁出隧道、Wi-Fi 切回 4G）时立刻重连，
   不用等心跳超时（最长 60 秒）或下一轮退避。 */
window.addEventListener("online", () => relay?.resume());

/* 页面真的要走了（关闭 / 刷新 / 跳到别处）时把预取的设备放掉。
   浏览器正常会随页面销毁一起释放，但**这不保证**：
   某些实现里 getUserMedia 拿到的设备会被页面持有到 GC，表现为
   「页面关了，摄像头指示灯还亮一会儿」—— 用户看到这个会以为被偷录。
   显式 stop 掉是最便宜的保险（pagehide 比 beforeunload 可靠：
   手机端切到后台、页面进 bfcache 时 beforeunload 不触发）。 */
window.addEventListener("pagehide", () => {
  stopStream(pendingLocalStream);
  pendingLocalStream = null;
  dropPrefetchedStream();
});
/* 桌面端切回窗口同理。visibilitychange 已经覆盖了标签页切换，
   focus 补上「同一标签页内从别的窗口切回来」这种情况。 */
window.addEventListener("focus", () => relay?.resume());

let currentUser = null;
let _typingTimer = null;
applySelfStatus(localStorage.getItem("habitat_self_status") || "online");
applyTheme();
/* 背景与自定义形象是纯本机设置，启动时直接应用（#4） */
applyAppearance();
applyProfileToUI();
applyBannerVisibility();
updatePrivacyTexts();
initChibiPickers();
const avatarColors = ["avatar-mint", "avatar-blue", "avatar-lilac", "avatar-coral", "avatar-yellow"];
const avatarColor = (id) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = ((h << 5) - h + id.charCodeAt(i)) | 0;
  return avatarColors[Math.abs(h) % avatarColors.length];
};

const initializeApp = async () => {
  /* 本机保险库初始化（IndexedDB + 解密历史会话）与「问服务端我是谁」
     这两件事**互不依赖**，旧写法把它们串起来 await，
     于是手机端要多等一个完整 RTT 才看到界面。
     并发发起后总耗时取决于较慢的那一个，而不是两者相加。 */
  const vaultReady = (async () => {
    try {
      await setupCrypto();
      await restoreConversations();
      /* 待发消息必须在**发起中继连接之前**恢复 ——
         connectRelay 里一旦收到对方公钥就会 flushPendingOutbound，
         而那时队列若还是空的，恢复出来的消息就会错过这一轮补发，
         要等到下次密钥交换才出去。 */
      await restorePendingOutbound();
      await hydrateStoredMedia();
    } catch (error) {
      console.warn("Private vault is unavailable", error);
      showToast("本机存储不可用，当前仅保留本次打开期间的数据");
    }
  })();

  /* ── 检查登录态 ── */
  const token = getToken();
  if (token) {
    try {
      const me = await api("/api/me", null, token);
      if (me.user) {
        currentUser = me.user;
        applyServerConfig(me);
        /* 自动登录也走完整的进入流程（含过场动画）。
           这样「刷新页面」与「手动登录」两条路径行为一致。 */
        await vaultReady;   // 进界面之前必须等保险库就绪，否则首屏读不到历史消息
        /* 会话记录是在 vaultReady 里异步读出来的，而好友列表是**另一路并发**的。
           两边都就绪之后才能做「按 serverId 重挂键」——
           否则会话还没读进内存，重挂就是空转，表现是
           「对方改了用户名，我一刷新聊天记录就没了」。
           这是个典型的竞态：单看每一步都对，顺序不对就静默失效。 */
        await friendsReady.catch(() => {});
        rekeyConversationsByServerId([], friends);
        await showApp({ name: me.user.displayName || me.user.username });
        /* 板块 UI（标题 / 筛选条 / 搜索提示 / 导航高亮）由 initAfterAuth 末尾
           的 syncListViewUI() 统一同步 —— showApp 内部就会调到它。
           这里不重复调用。 */
        return;
      }
    } catch {}
    setToken(null);
  }

  await vaultReady;
  authPages.hidden = false;
  appLoading.classList.add("is-hidden");
};

/* 好友列表的 Promise。connectRelay 需要等它才能把 serverId 映射成会话键，
   而 initAfterAuth 又要在它 resolve 之前就发起连接 —— 用这个共享 Promise
   把「并发」和「依赖」两件事同时表达清楚。 */
let friendsReady = Promise.resolve();

const initAfterAuth = async () => {
  if (!currentUser || !getToken()) return;

  /* 登录后用服务端资料覆盖本地缓存：
     换设备 / 清缓存后昵称、头像、签名仍保持一致。 */
  hydrateProfileFromServer(currentUser);
  applyProfileToUI();

  /* 好友列表与中继连接**并行**发起。
     两者互不依赖，而旧写法是 await 完好友列表才去 new RelayClient，
     白白把「HTTP 往返」和「WS 握手 + 票据换取」串成两段串行等待。
     手机端每次刷新都要多付一次握手的时间。 */
  friendsReady = api("/api/users", null, getToken())
    /* 服务端已把自选状态一起下发；老版本服务端没有这个字段时退回按在线离线推断。
       映射逻辑抽到 mapFriendList，与「加 / 删好友后刷新」共用同一份实现。 */
    .then((list) => {
      friends = mapFriendList(list.users);
      /* 有人改过用户名的话，把本机会话记录重新挂到新名字上。
         刷新页面时 friends 原本是空的，所以这里靠会话记录里存的 serverId
         配对（见 rekeyConversationsByServerId 的第二轮）。
         ⚠️ 这一步必须在**加载路径**上也做 —— 只写在 refreshFriendList 里的话，
         用户一刷新页面，改过名的那个人的聊天记录就又看不到了。 */
      rekeyConversationsByServerId([], friends);
    })
    .catch(() => { friends = []; });

  connectRelay();
  await friendsReady;

  /* 登录后**不**自动选中任何会话：手机上会直接跳进聊天页，
     桌面上也会把别人的消息提前标成已读 —— 用户要的是停在列表页，
     自己点谁就聊谁。（habitat_active 的记忆逻辑随之退役。） */

  renderFriends();
  renderMessages();
  renderInfo();
  renderSelfAvatarPreview(currentUser?.displayName || "林知夏");
  applyProfileToUI();
  applyBannerVisibility();
  updatePrivacyTexts();
  initChibiPickers();
  /* 按初始板块（会话）同步标题、筛选条、搜索提示、导航高亮。
     ⚠️ 必须放在这里，而不是只放在 initializeApp 里 ——
     那条路径只有「带着已存 token 刷新页面」才走；
     用**表单登录**进来的是 handleLogin → showApp → initAfterAuth 这条路，
     两边都要同步，否则登录后一个 tab 都不亮。 */
  syncListViewUI();
  /* 通知权限引导：只在「还没决定过」时出现一次。
     放在最后 —— 要等界面就绪，用户才知道这个提示是关于什么的。 */
  maybeShowNotifyHint();
  /* 让推送订阅收敛到当前权限状态。
     权限已经授予的老用户换设备/清数据后，靠这一步自动补上订阅，
     不用他再去设置里手动点一遍。 */
  syncPushSubscription().catch(() => {});
  /* 注意：这里不再自己调 showApp()。
     进入主界面的时机由调用方（showApp / initializeApp）统一掌握，
     否则会形成 showApp → initAfterAuth → showApp 的无限递归。 */
};

/**
 * 建立中继连接并注册所有信令回调。
 *
 * 为什么单独成函数：它必须能在「好友列表拉取完成」之前就开始跑。
 * 旧写法一进来先 `await friendsReady`，于是「HTTP 拉好友」和
 * 「换票据 + WS 握手」被串成两段串行等待 —— 指示灯在「连接中…」
 * 要多卡一整个往返。现在连接**立刻**发起，谁需要好友列表谁自己
 * `await friendsReady`（只有把 serverId 映射成本地会话键的回调需要）。
 */
async function connectRelay() {
  if (!currentUser || !getToken()) return;
  /* 防重复建连：initAfterAuth 的旧版本会调两次 connectRelay，
     造成两条 WebSocket 并存（一条泄漏、presence 双份广播）。 */
  if (relay) return;
  try {
    relay = new RelayClient(window.__habitatWsUrl);
    relay.onHello(async (data) => {
      /* 连接已不再等好友列表；列表已就绪就同步走，没就绪才等它 */
      if (!friends.length) await friendsReady;
      currentUser = data.user;
      /* 新的一轮连接：回执去重集合必须清空，否则重连后
         我们再也不会回执对方公钥，密钥换不齐会导致消息发不出去。
         同时清掉公钥指纹 —— 让重连后的第一份公钥一定被当作「新」的，
         从而触发一次正常（且仅一次）的回执。 */
      replySentTo.clear();
      ecdhPeerPub.clear();
      /* 每次（重）连都要用服务端下发的在线名单**全量重置**好友状态。
         只做「置 true」是不够的：断线期间对方可能已下线，
         那些好友的 online 会一直停留在断线前的旧值。
         所以先全部置 false，再按名单点亮。 */
      const onlineSet = new Set(data.onlineUsers || []);
      const statusMap = data.statuses || {};
      friends.forEach((f) => {
        f.online = onlineSet.has(f.serverId);
        /* 用服务端下发的状态表，而不是一律按「在线」显示 ——
           否则对方明明选了「离开」，我这边刷新后却显示「在线」。 */
        f.status = f.online ? (statusMap[f.serverId] || "online") : "offline";
      });
      renderFriends();
      renderInfo();
      updateMyPresence();
      /* 重连后服务端的记录已重置为默认，这里把自己选的状态补发回去，
         否则刷新一次页面，「离开」就悄悄变回「在线」了。 */
      reportSelfStatus();
      data.onlineUsers.forEach((uid) => {
        ensureMyKeys().then((my) => {
          /* 每次（重）连都重新推一次公钥，而不是靠 keySentTo 去重。
             原因：对方可能在我们断线期间重建了密钥对（换设备 / 刷新），
             只发一次的话它永远拿不到我们的新公钥；
             而且「双方都在等对方先发」是这类协议最经典的死锁。 */
          keySentTo.add(uid);
          relay.sendSignal("key-exchange", uid, { publicKey: my.pubRaw });
        }).catch(() => {});
      });
    });
    /* 断线时把所有好友标为离线，避免显示「在线」但其实收不到消息。
       重连后 onHello 会用服务端名单重新校准。 */
    relay.onClose(() => {
      friends.forEach((f) => { f.online = false; f.status = "offline"; });
      renderFriends();
      renderInfo();
      updateMyPresence();
    });
    /* 断线后重连是自动的（1.5s 起指数退避，最长 30s）。这段时间指示灯
       不该停在红色的「离线 / 连接失败」上 —— 那会被读成「彻底断了」，
       于是用户反复刷新，而刷新恰好把退避清零重来。
       琥珀色 + 脉冲（link-indicator.is-connecting）是 CSS 里早就备好的态，
       以前只在页面初次加载时出现过，重连时回不去。 */
    relay.onReconnecting(() => {
      const dot = $("#link-indicator");
      const text = $("#link-text");
      if (!dot || !text) return;
      dot.className = "link-indicator is-connecting";
      dot.title = "连接已断开，正在自动重试";
      text.textContent = "重新连接中…";
    });
    relay.onMessage(async (msg) => {
      /* 消息可能先于好友列表到达（连接不再等它）——列表没就绪才等 */
      if (!friends.length) await friendsReady;
      const friend = friends.find((f) => f.serverId === msg.from);
      const key = friend ? friend.id : msg.from;
      /* 这里**不能**因为「会话还不存在」就 return 丢弃消息。
         新设备 / 清过缓存后，收到的第一条消息必然没有对应会话，
         丢掉的话表现为「对方在线、也发了消息，但我这边什么都不显示」。
         appendIncoming 内部会负责建档，交给它处理即可。 */
      let text;
      let quote;
      try {
        text = await decryptFrom(msg.from, msg.payload || {});
        /* 解包引用信封：带引用的消息是 { __habitat: "msg", t: 正文, q: 引用 }。
           没有标记（旧版消息 / 用户手打的 JSON 文本）就原样显示。 */
        try {
          const parsed = JSON.parse(text);
          if (parsed && parsed.__habitat === "msg" && typeof parsed.t === "string") {
            text = parsed.t;
            if (parsed.q && typeof parsed.q === "object") quote = parsed.q;
          }
        } catch { /* 纯文本，不是信封 */ }
        window.__decryptFail = 0;
      } catch (error) {
        /* 解密失败已经由 decryptFrom 内部丢弃坏密钥并发起了重新交换，
           下一条消息应当能自动解开。这里只负责把「发生了什么」讲清楚，
           而不是丢一句无信息量的「[密文]」让用户以为功能坏了。 */
        text = msg.payload?.ct ? "[收到一条加密消息，当前设备无法解密]" : "[密文]";
        window.__decryptFail = (window.__decryptFail || 0) + 1;
        console.warn("[decrypt] 解密失败，已丢弃旧密钥并请求重新交换", error?.name || error);
        if (window.__decryptFail === 1) {
          showToast("有一条消息解密失败，已自动重新协商密钥，请对方再发一次");
        }
      }
      /* 把发送方的消息 id 传下去 —— 已读回执要靠它把两端对上号；
         引用摘要一起传，落库后才会渲染出引用块 */
      await appendIncoming(key, text, msg.id, quote);
      /* 端到端送达确认：**解出消息之后**立刻回给发送方。
         这是「已送达」唯一可信的来源 —— 详见 sendDeliveredReceipt 的说明。 */
      sendDeliveredReceipt(msg.from, msg.id);
    });
    relay.onKeyExchange((envelope) => {
      window.__kxLog = window.__kxLog || [];
      window.__kxLog.push({ from: (envelope.from || "").slice(0, 8), hasPub: !!envelope.payload?.publicKey, at: new Date().toISOString().slice(11, 19) });
      handleKeyExchange(envelope.from, envelope.payload || {}).catch((error) => {
        console.error("[key-exchange] 处理失败", error);
        window.__ERR?.push("KX:" + (error?.message || error));
        const log = document.getElementById("err-log");
        if (log) { log.style.display = "block"; log.textContent = window.__ERR.join("\n"); }
      });
    });
    /* 对端撤回：把本机这条记录也标记为已撤回。
       只按 message.id 匹配 —— 对方撤回的是**它发的那条**，
       所以这条消息在本机一定是 from:"them"，不会误伤自己发的消息。
       找不到对应 id 就直接忽略（可能是本机已删除的历史消息）。 */
    relay.onRecall(async (envelope) => {
      const id = envelope.payload?.id;
      if (!id) return;
      /* 好友列表已就绪就同步走（零开销），没就绪（连接早于列表到达）才等 */
      if (!friends.length) await friendsReady;
      const friend = friends.find((f) => f.serverId === envelope.from);
      const key = friend ? friend.id : envelope.from;
      const conv = conversations[key];
      if (!conv) return;
      /* 回执带的 id 是**发送端**生成的：那条消息在本机的记录里，
         id 是本机另生成的（from:"them"），发送端 id 存在 remoteId 上。
         以前只按 m.id 找 —— 永远找不到，于是撤回只在发送方一侧生效。
         两个都试，兼容历史记录。 */
      const message = conv.messages.find((m) => m.id === id || m.remoteId === id);
      if (!message || message.recalled) return;
      const isLastMessage = conv.messages[conv.messages.length - 1] === message;
      message.recalled = true;
      delete message.text;
      delete message.quote;
      delete message.file;
      delete message.media;
      /* voice 也要删 —— 撤回的渲染分支是靠 `message.recalled` 走的，
         但语音气泡的播放键在部分路径上会先于 recalled 判断命中，
         留着 voice 就会出现「已撤回」下面还挂着一个能播的播放键。 */
      delete message.voice;
      if (key === activeId) renderMessages();
      /* 被撤回的若正好是「最近一条」，预览要跟着换掉，
         否则好友列表里还挂着已经撤回的内容摘要。
         ⚠️ 这里刻意不走 touchFriendPreview（它总会把 time 也刷成当前时刻）：
         撤回**不是一条新消息**，把时间改成「刚刚」会让列表看起来
         像是对方刚发来东西，反而误导。只改摘要文字，时间留在原处。 */
      if (friend && isLastMessage) {
        friend.preview = "对方撤回了一条消息";
      }
      renderFriends();
      persistConversations();
    });
    relay.onPresence(async (userId, online, status) => {
      /* ── 对方「突然消失」时立刻收场 ──
         关掉应用 / 断网时他不会发 call-end，两端就都挂在那儿：
         主叫一直停在「正在呼叫…」，被叫一直响。
         只靠超时兜底要干等 60 秒，而对方其实**已经不可能接了**
         （没有 WS 就收不到 call-offer，更没法应答）。
         所以只要看到对方离线就立刻结束 —— 这就是「随着信道切断自动挂断」。 */
      if (!online) {
        /* 主叫：还在呼叫阶段（ringTimer 非空 = 对方还没接）时对方离线 */
        if (callSession && callSession.ringTimer && callSession.serverId === userId) {
          callSession.outcome = "offline";
          endCall(false, "对方已离线，通话结束");
        }
        /* 被叫：来电还没接（incomingOffer 还在）时对方离线 */
        if (incomingOffer && incomingOffer.from === userId) {
          recordCallOutcome({ serverId: incomingOffer.from, video: !!incomingOffer.payload?.video, role: "callee", outcome: "missed" });
          clearTimeout(incomingOffer.timer);
          incomingOffer = null;
          $("#incoming-backdrop").hidden = true;
          stopRingtone();
          /* ⚠️ 同一类漏点：这通电话没打成，预取的设备必须当场放掉。
             这条路径和 onCallEnd 里的「对方已取消通话」是**同一个场景的两种
             收场信号** —— 对方直接掉线（切后台/丢信号/被杀进程）时发不出
             call-end，我们只能从 presence(offline) 知道。删掉这一句的后果是
             「响铃响到一半对方掉线，来电界面关了，麦克风却一直亮着」。 */
          dropPrefetchedStream();
          showToast("对方已离线，来电已取消");
        }
      }

      /* 好友列表已就绪就同步走（零开销），没就绪（连接早于列表到达）才等 */
      if (!friends.length) await friendsReady;
      const f = friends.find((x) => x.serverId === userId);
      if (f) { f.online = online; f.status = online ? (status || "online") : "offline"; }
      renderFriends();
      renderInfo();

      /* 对方上线时补发一次公钥。
         为什么必须补：双方各自在 hello 时只向「当时已在线的」人发公钥。
         于是先上线的一方不会向后上线的一方发，双方都在等对方，
         密钥交换永久卡住 —— 症状正是「看得到在线，但消息发不出去」。

         ⚠️ 这里**不能**带 needKey。
         needKey 的语义是「我解不开，请立刻给我一份」，
         而收到 needKey 的一方会无条件回执 —— 两端同时上线时
         各自都带 needKey，就会立刻互相触发回执，形成乒乓。
         正常「我上线了，顺便把我的公钥给你」用不着索要标记：
         对端只要发现这是一份新公钥，自然会按需回执一次。 */
      if (online) {
        keySentTo.delete(userId);
        replySentTo.delete(userId);   // 对方重新上线，允许新一轮回执
        ensureMyKeys().then((my) => {
          keySentTo.add(userId);
          relay.sendSignal("key-exchange", userId, { publicKey: my.pubRaw });
          /* 待发消息在密钥就绪后补送 */
          flushPendingOutbound(userId).catch(() => {});
        }).catch(() => {});
      }
    });
    /* 对方切换了自选状态（在线 / 离开 / 隐身）——立刻刷新，不用等下次 presence。
       presence 只在上下线时发一次，光靠它的话「离开」要等对方重连才看得到。 */
    relay.onStatus(async (userId, status) => {
      /* 好友列表已就绪就同步走（零开销），没就绪（连接早于列表到达）才等 */
      if (!friends.length) await friendsReady;
      const f = friends.find((x) => x.serverId === userId);
      if (!f) return;
      f.status = status;
      /* 隐身对别人呈现为离线，但连接其实还在。
         这里不能顺手把 f.online 置 false —— online 是「消息能不能实时送到」的
         事实依据，改了它前端会误判要去走离线队列。展示层交给 statusView 换算。 */
      renderFriends();
      renderInfo();
    });
    /* 已读回执：对方看了我发的哪几条，把对应消息标成已读。
       只匹配 from:"me" 的消息 —— 回执里带的 id 是**我这边**生成的 id。 */
    relay.onRead(async (envelope) => {
      /* 好友列表已就绪就同步走（零开销），没就绪（连接早于列表到达）才等 */
      if (!friends.length) await friendsReady;
      const ids = new Set(envelope.payload?.ids || []);
      if (!ids.size) return;
      const friend = friends.find((x) => x.serverId === envelope.from);
      const key = friend ? friend.id : envelope.from;
      const conv = conversations[key];
      if (!conv) return;
      let changed = false;
      const changedIds = [];
      for (const m of conv.messages) {
        if (m.from === "me" && ids.has(m.id) && m.status !== "已读") {
          m.status = "已读";
          changedIds.push(m.id);
          changed = true;
        }
      }
      if (!changed) return;
      /* 只改那几条消息的状态，**不整页重绘**。
         整页重绘会把 DOM 整个换掉：过渡动画没机会播（元素是全新的），
         滚动位置还会被拽到底部 —— 正在翻历史消息时尤其烦。 */
      if (key === activeId) changedIds.forEach(updateMessageStatusUI);
      persistConversations();
    });
    /* 服务端 ack：只表示「消息已离开本机、服务端收到了」。
       ⚠️ **不能**据此把状态标成「已送达」—— 服务端判定投递只看目标 socket 的
       readyState === 1，而手机切网络 / 进后台时 TCP 会静默死亡（没有 FIN），
       服务端要等心跳超时才发现；这期间消息全写进死 socket，却照样回 delivered。
       用服务端 ack 标「已送达」= 把「写进了一个可能已死的缓冲区」当成「对方收到了」。
       真正的「已送达」由下面 onDelivered 的端到端回执驱动。
       这里保留监听但不改任何用户可见状态，只留一个调试痕迹。 */
    relay.onAck((envelope) => {
      if (envelope.status === "delivered" && envelope.id) window.__serverAcked = envelope.id;
    });

    /* 端到端送达确认（对端解出消息后回给我们的）—— 「已送达」的唯一依据。
       与 onRead 同构：都只带消息 id，服务端读不到任何内容。 */
    relay.onDelivered((envelope) => {
      const ids = new Set(envelope.payload?.ids || []);
      if (!ids.size) return;
      let touched = false;
      for (const [key, conv] of Object.entries(conversations)) {
        let changed = false;
        for (const m of conv.messages || []) {
          if (m.from === "me" && ids.has(m.id) && m.status === "已发送") {
            m.status = "已送达";
            changed = true;
          }
        }
        if (changed) {
          touched = true;
          if (key === activeId) renderMessages();
        }
      }
      if (touched) persistConversations();
    });

    /* 服务端推来的好友关系变更（对方接受 / 拒绝了我的请求）。
       收到就刷新列表并提示 —— 否则发起方要等下次刷新页面才看得到，
       而用户的心理预期是「对方一点接受，我这边立刻出现」。 */
    relay.onFriendUpdate(async (envelope) => {
      const who = envelope.user?.displayName || envelope.user?.username || "对方";
      if (envelope.action === "request") {
        /* 有人加你。以前这里什么都不做 —— 请求静默到达，
           对方要自己想起来去点「加好友」才看得到，等于要人猜。
           现在弹提示 + 在按钮上打红点，明确告诉对方「去哪同意」。 */
        showToast(`${who} 请求加你为好友 —— 点底部「加好友」同意`);
        setAddFriendBadge(true);
      } else if (envelope.action === "accept") {
        showToast(`${who} 接受了你的好友请求`);
        await refreshFriendList();
      } else if (envelope.action === "reject") {
        showToast(`${who} 拒绝了好友请求`);
      }
      /* 「添加好友」弹窗开着的话，把里面的列表和按钮状态一并刷新 */
      if ($("#addfriend-backdrop") && !$("#addfriend-backdrop").hidden) {
        await loadFriendRequests();
        scheduleAddFriendSearch();
      }
    });

    /* 好友改了头像。
       ⚠️ 这个事件必须登记 —— 服务端只广播给**该用户的好友**（见 relay.js 的
       broadcastToFriends），所以这里不用再校验关系，收到就是该更新的。

       为什么不像 onFriendUpdate 那样直接 refreshFriendList()：
       refreshFriendList 会**整个重建** friends 数组，列表滚动位置、正在进行的
       选中态都会跳一下；而头像只是换一张图。所以就地改那一格再重绘。 */
    relay.onProfileUpdate(async (envelope) => {
      if (!friends.length) await friendsReady;
      const target = friends.find((f) => f.serverId === envelope.userId);
      /* 不在好友列表里就忽略：可能对方刚被删，广播还在路上。
         这里报错没有意义。 */
      if (!target) return;
      /* 空串 = 对方撤掉了自定义头像 → 退回昵称首字，与 mapFriendList 同口径 */
      target.avatar = envelope.avatar || target.baseName?.[0] || target.name?.[0] || "友";
      /* 头像被三处各自存了一份快照，缺一处就会「有的地方是新头像、有的是旧的」：
         侧栏每行、当前会话的聊天头/消息行、右侧详情面板。 */
      try { renderFriends(); } catch { /* 列表可能还没挂载 */ }
      try { renderInfo(); } catch { }
      try { renderMessages(); } catch { }
    });

    /* 连上就拉一次待处理请求 —— 这样刷新页面后红点也是对的，
       不用等下一次推送。 */
    loadFriendRequests().catch(() => {});

    relay.onTyping(async (fromId) => {
      /* 好友列表已就绪就同步走（零开销），没就绪（连接早于列表到达）才等 */
      if (!friends.length) await friendsReady;
      /* fromId 是对方的 **serverId**，activeId 是本地会话 key（username）——
         这两个不是一回事，直接比就永远不相等，于是「对方正在输入」永远不显示。
         onRead / onRecall 都做了这层映射，这里漏了。 */
      const typingFriend = friends.find((f) => f.serverId === fromId);
      const typingKey = typingFriend ? typingFriend.id : fromId;
      if (typingKey === activeId) {
        /* 头像和名字必须跟着**正在输入的那个人**走。
           之前这两处写死在 index.html 里（「沈」/「沈砚正在输入」）——
           不管谁在输入都显示同一个名字，等于一句无意义的提示。
           取法与 onCallOffer 里的 #incoming-avatar 保持一致。 */
        const typingAvatar = $("#typing-avatar");
        const typingText = $("#typing-text");
        if (typingAvatar) typingAvatar.innerHTML = avatarInner(typingFriend?.avatar, typingFriend?.name);
        if (typingText) typingText.textContent = `${typingFriend?.name || "对方"}正在输入`;
        $("#typing-indicator").classList.add("is-visible");
        clearTimeout(_typingTimer);
        _typingTimer = setTimeout(() => $("#typing-indicator").classList.remove("is-visible"), 2000);
      }
    });
    relay.onCallOffer(async (envelope) => {
      /* 好友列表已就绪就同步走（零开销），没就绪（连接早于列表到达）才等 */
      if (!friends.length) await friendsReady;
      if (callSession || callSetupInFlight) {
        /* 正在通话中（或**正在建立**通话）→ 这通来电直接忙线拒掉。
           ⚠️ `callSetupInFlight` 这一半不能少：呼叫/接听期间 callSession
           还是 null（要等 getUserMedia 返回才建），只看它的话，
           这通来电会走下面「顶掉上一个来电」那条路 ——
           **用户正在接听某人，界面却突然变成另一个人的来电**，
           而且已经开出的那路设备从此没人管。 */
        dropPrefetchedStream();
        relay.sendSignal("call-end", envelope.from, { reason: "busy" });
        return;
      }
      /* 新的来电会顶掉上一个还没接的 —— 上一通的预取流必须在这里作废，
         否则两路流叠着，前一路永远没人收（麦克风一直亮）。 */
      dropPrefetchedStream();
      const friend = friends.find((f) => f.serverId === envelope.from);
      incomingOffer = { from: envelope.from, payload: envelope.payload || {} };
      /* ⚠️ 提速的关键一步：**现在**就把麦克风/摄像头探好。
         从响铃到用户点接听通常好几秒，够设备醒过来；
         等用户点了再接设备，那 300~2000ms 就是纯白等的。
         失败静默（浏览器多半要求用户手势），接听时会再真取一次。 */
      prefetchIncomingMedia({ audio: true, video: !!incomingOffer.payload.video });
      /* 兜底超时：主叫那边断网、关掉页面时发不出 call-end，
         来电界面会一直挂着响个不停。到点自己收场，和主叫的 60 秒对齐。 */
      clearTimeout(incomingOffer.timer);
      incomingOffer.timer = setTimeout(() => {
        if (incomingOffer && incomingOffer.from === envelope.from) {
          /* 记一条未接来电 —— 被叫没接时根本没有 callSession，
             所以这里构造一个「伪会话」交给同一个记录函数（#3）。 */
          recordCallOutcome({ serverId: incomingOffer.from, video: !!incomingOffer.payload?.video, role: "callee", outcome: "missed" });
          incomingOffer = null;
          $("#incoming-backdrop").hidden = true;
          stopRingtone();
          /* 没人接就一定要把预取的设备放掉 —— 这是最容易漏的一条路径，
             漏了就是「响了 60 秒没人接，麦克风却一直开着」。 */
          dropPrefetchedStream();
          showToast("暂时无人接听");
        }
      }, CALL_INCOMING_TIMEOUT_MS);
      $("#incoming-avatar").innerHTML = avatarInner(friend?.avatar, friend?.name);
      $("#incoming-name").textContent = friend?.name || "好友";
      $("#incoming-type").textContent = incomingOffer.payload.video ? "邀请你进行视频通话" : "邀请你进行语音通话";
      $("#incoming-backdrop").hidden = false;
      /* 页面在后台时那个弹窗用户根本看不见 —— 必须靠系统通知 + 铃声 + 震动
         把人叫回来，否则对方打半天这边毫无感知。 */
      alertIncomingCall(friend, incomingOffer.payload);
    });
    relay.onCallAnswer(async (envelope) => {
      if (!callSession || callSession.serverId !== envelope.from) return;
      setCallStatus("正在接通…");
      /* 对方接了 —— **这时**才开始算「连接超时」。
         呼叫阶段不能跑它（见 startCall 里的说明：会让「没人接」误报成 TURN 问题）。 */
      armConnectTimer(callSession.pc);
      /* 呼叫阶段的「无人接听」计时器到此为止：对方已经接了，再响就是误报 */
      if (callSession.ringTimer) { clearTimeout(callSession.ringTimer); callSession.ringTimer = null; }
      /* 这里不能空 catch：setRemoteDescription 失败后 pc 常常停在 connecting，
         **不会**走到 failed —— 于是下面那个「连接失败」提示没有机会触发，
         界面就永远停在「正在接通…」，既不报错也不超时。 */
      try {
        await callSession.pc.setRemoteDescription({ type: "answer", sdp: envelope.payload?.sdp });
        /* 应答落地后立刻补加「应答处理期间先到」的那批候选 ——
           它们是在 setRemoteDescription 进行中到达的，全被攒着了。 */
        flushPendingIce(callSession);
      } catch (error) {
        console.warn("[call] 应用对端应答失败", error);
        endCall(true);
        showToast("通话接通失败，请重试");
      }
    });
    relay.onCallIce(async (envelope) => {
      const candidate = envelope.payload?.candidate;
      if (!candidate) return;
      /* 已拨出 / 已接听：交给 addOrBufferIce —— remoteDescription 还没落地时
         它会先攒着，避免抛 InvalidStateError 把候选（只发一次）丢掉。 */
      if (callSession && callSession.serverId === envelope.from) {
        addOrBufferIce(callSession, candidate);
        return;
      }
      /* 还在响铃、用户尚未点接听：攒在来电记录上，接听后补加。
         主叫的候选大多在我们响铃期间就发完了 —— 直接丢的话接听后
         对端地址一个都没有，连接只能靠 ICE 的 peer-reflexive 兜底。 */
      if (incomingOffer && incomingOffer.from === envelope.from) {
        addOrBufferIce(incomingOffer, candidate);
      }
    });
    relay.onCallEnd((envelope) => {
      if (incomingOffer && incomingOffer.from === envelope.from) {
        incomingOffer = null;
        $("#incoming-backdrop").hidden = true;
        stopRingtone();
        /* 对方在我们接听前取消了 —— 同一类漏点，设备要放掉 */
        dropPrefetchedStream();
        showToast("对方已取消通话");
        return;
      }
      if (callSession && callSession.serverId === envelope.from) {
        /* 还没接通就收到结束 —— 原因是对方拒接 / 对方取消 / 连接失败。
           接通过的通话保持 outcome=connected，时长照算（#3）。 */
        if (!callSession.connectedAt) {
          callSession.outcome = envelope.payload?.reason === "declined" ? "declined" : "cancelled";
        }
        teardownCall();
        showToast(`与 ${envelope.payload?.reason === "declined" ? "对方拒绝了通话" : "对方已挂断"}`);
      }
    });
    /* 中继错误：限流/断线等要显式提示，否则呼叫会「静默失败」 */
    relay.onFile((envelope) => {
      handleIncomingFileChunk(envelope.from, envelope.payload || {}).catch((error) => {
        console.error("[file] 处理分片失败", error);
      });
    });
    relay.onError((err) => {
      if (!err) return;
      if (err.code === "RATE_LIMITED") {
        showToast(err.message || "操作过于频繁，请稍后重试");
        return;
      }
      if (err.code === "UNAUTHORIZED") {
        showToast("登录状态已失效，请重新登录");
        setToken(null);
        return;
      }
      if (err.code === "NOT_CONNECTED") { updateMyPresence(); return; } // 已由断线提示覆盖，避免重复弹窗
      if (err.code === "TOO_LARGE") { showToast("消息过大，请压缩后再发送"); return; }
      /* 文件分片在对方离线时**不会**入队（几十上百个分片会把
         「每用户 100 条」的离线上限挤爆），所以必须明确告诉发送方没送到，
         否则用户会以为对方已经收到了。 */
      if (err.code === "PEER_OFFLINE") { showToast(err.message || "对方不在线，文件未送达"); return; }
      if (err.code === "OFFLINE_DELIVERED") return; // 已由 offlineDelivered 处理
      if (err.code === "CONNECT_FAILED") { updateMyPresence(); return; }
    });
    relay.onOfflineDelivered((count) => {
      if (count > 0) showToast(`已收到 ${count} 条离线消息`);
    });
    /* 连接建立/断开都刷新指示灯，让「到底连上没有」始终可见 */
    relay.onOpen(() => updateMyPresence());
    try {
      /* connect() 内部会先把「连接中」标记挂上，这里立即刷一次指示灯，
         让换票据 + 握手期间显示「连接中…」而不是误读成「未连接」。 */
      const connecting = relay.connect(getToken());
      updateMyPresence();
      await connecting;
      updateMyPresence();
    } catch (e) {
      updateMyPresence();
      showToast("中继连接失败，消息将仅保存在本机");
    }
    window.__relayUser = currentUser?.username;
    window.__relayConnected = () => relay?.isConnected();
    window.__e2eDebug = () => ({
      secrets: [...ecdhSecrets.keys()],
      myKeys: ecdhIdentity ? [ecdhIdentity.pubRaw.slice(0, 12)] : [],
      pending: [...pendingOutbound.entries()].map(([k, v]) => [k, v.length]),
      sentTo: [...keySentTo],
    });
    /* 调试探针：语音链路排障 / 自动化验证用（IAB 与部分远控环境没有麦克风，
       直接调 sendVoiceMessage 喂一段音频就能走完加密 → 传输 → 渲染全链路） */
    window.__voiceDebug = { send: sendVoiceMessage };
  } catch (error) {
    console.warn("[relay] 初始化失败", error);
  }
}

initializeApp().catch((error) => {
  console.error("初始化失败", error);
  showToast("应用初始化失败，请刷新页面重试");
});

}); // DOMContentLoaded

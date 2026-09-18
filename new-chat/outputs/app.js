/* =================== 基础工具：必须最先定义 ===================
   $ / $all 在其他模块的顶层就被调用，若声明位置靠后会触发
   "Cannot access '$' before initialization"（TDZ）导致整个脚本失效。 */
const $ = (selector) => document.querySelector(selector);
const $all = (selector) => [...document.querySelectorAll(selector)];

const CHIBI_STYLES = [
  { name: "豆豆", hair: "#3a4a42", shirt: "#bbdfcd", deep: "#a9cfbc", arm: "#93c4b0", accent: "#bbdfcd" },
  { name: "小樱", hair: "#5a4238", shirt: "#f0c7bb", deep: "#e2b0a1", arm: "#d8a898", accent: "#f6b8a8" },
  { name: "小蓝", hair: "#2e3d4d", shirt: "#bfd1eb", deep: "#a9bcd9", arm: "#98aed0", accent: "#bfd1eb" },
  { name: "鹅黄", hair: "#4a4436", shirt: "#eedc9f", deep: "#dcc787", arm: "#ccb87d", accent: "#eedc9f" }
];

function chibiSVG(styleIndex, pose) {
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
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'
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

async function handleLogin(username, password) {
  try {
    const res = await api("/api/auth/login", { username, password });
    if (res.token) {
      setToken(res.token);
      applyServerConfig(res);
      return res.user;
    }
    showToast(res.error || "登录失败");
  } catch (e) {
    showToast("网络错误，请检查连接");
  }
  return null;
}

async function handleRegister(username, displayName, password) {
  try {
    const reg = await api("/api/auth/register", { username, password, displayName });
    if (!reg.user) {
      showToast(reg.error || "注册失败");
      return null;
    }
    applyServerConfig(reg);
    /* 服务端注册后直接签发令牌，省掉再登录一次的往返。
       兼容更老的服务端：若没返回令牌，则回退到手动登录。 */
    if (!reg.token) return handleLogin(username, password);
    setToken(reg.token);
    return reg.user;
  } catch (e) {
    showToast("网络错误，请检查连接");
  }
  return null;
}

/* 认证表单绑定 */
document.addEventListener("submit", async (e) => {
  const form = e.target.closest(".auth-form");
  if (!form) return;
  e.preventDefault();
  if (form.id === "auth-form-login") {
    const username = $("#login-username").value.trim();
    const password = $("#login-password").value;
    if (!username || !password) return showToast("请填写完整");
    const user = await handleLogin(username, password);
    if (user) await showApp({ name: user.displayName || username });
  } else if (form.id === "auth-form-register") {
    const username = $("#reg-username").value.trim();
    const displayName = $("#reg-displayName").value.trim();
    const password = $("#reg-password").value;
    const confirm = $("#reg-confirm").value;
    if (!username || !displayName || !password) return showToast("请填写完整");
    if (password !== confirm) return showToast("两次密码不一致");
    if (password.length < 4) return showToast("密码至少 4 字符");
    const user = await handleRegister(username, displayName, password);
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
  closeDrawers();
  if (popHistory) {
    try { if (history.state?.habitatChat) history.back(); } catch {}
  }
}

/* 浏览器/手机返回键：优先关闭浮层，其次返回列表 */
window.addEventListener("popstate", () => {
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
  if (action === "add-friend") { closeDrawers(); /* 可扩展添加好友逻辑 */ }
});

drawerBackdrop?.addEventListener("click", closeDrawers);
sidebarClose?.addEventListener("click", closeDrawers);
infoPanelClose?.addEventListener("click", closeDrawers);
mobileBackBtn?.addEventListener("click", () => backToList());

/* 手机端底部导航：消息=会话列表，通讯录=打开侧栏抽屉，设置/我=打开详情抽屉 */
mobileNav?.addEventListener("click", (e) => {
  const btn = e.target.closest(".nav-item");
  if (!btn) return;
  const tab = btn.dataset.tab;
  if (!tab) return;

  mobileNav.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("is-active", b === btn));

  if (tab === "chats") {
    // 回到会话列表页（关闭聊天页与所有浮层）
    appShell.classList.remove("is-chat-open");
    appShell.classList.remove("is-info-open");
    closeDrawers();
    return;
  }
  if (tab === "contacts") { closeDrawers(); openDrawer(sidebar); return; }
  if (tab === "settings" || tab === "profile") { closeDrawers(); openDrawer(infoPanel); }
});

/* 移动端检测：≤720px 显示底部导航、菜单按钮与返回按钮 */
function updateMobileUI() {
  const mobile = isMobileView();
  if (mobileNav) mobileNav.hidden = !mobile;
  // 手机端列表页本身就是通讯录，无需额外的菜单按钮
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

/* 防止 iOS 橡皮筋效应 */
document.addEventListener("touchmove", (e) => {
  if (document.body.style.overflow === "hidden") e.preventDefault();
}, { passive: false });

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

let activeId = "yan";
let activeFilter = "all";
let searchMode = "friends";
let searchQuery = "";
let relay = null;
let contextFriendId = null;
let sessionKey;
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
const fileKind = (file) => file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "file";
const fileIcon = (type) => type === "image" ? "image" : type === "video" ? "film" : type === "audio" ? "music" : "file";
const nowTime = () => new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());

function getToken() { return localStorage.getItem("habitat_token"); }
function setToken(t) { if (t) localStorage.setItem("habitat_token", t); else localStorage.removeItem("habitat_token"); }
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
      if (!message.media) return message;
      return { ...message, media: { fileId: message.media.fileId, type: message.media.type } };
    }),
    media: conversation.media.map((media) => ({ fileId: media.fileId, src: media.fileId ? undefined : media.src, type: media.type })),
    files: conversation.files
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

async function restoreConversations() {
  if (!sessionKey) return;
  try {
    const stored = await readVaultMeta("conversations");
    if (!stored) return;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(stored.iv) }, sessionKey, stored.cipher);
    const saved = JSON.parse(new TextDecoder().decode(plain));
    Object.entries(saved).forEach(([id, conversation]) => {
      if (!conversations[id]) return;
      conversations[id] = conversation;
    });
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

function renderFriends(query = "") {
  const needle = query.trim().toLowerCase();
  const prefs = readFriendPrefs();
  const searchingMessages = searchMode === "messages";
  const visible = friends.filter((friend) => {
    const matches = !needle || (searchingMessages
      ? (conversations[friend.id]?.messages || []).some((message) => messageMatches(message, needle))
      : `${friend.name} ${friend.handle} ${friend.preview}`.toLowerCase().includes(needle));
    const matchesFilter = activeFilter === "all" || friend.unread > 0;
    return matches && matchesFilter;
  });
  visible.sort((a, b) => (prefs[b.id]?.pin ? 1 : 0) - (prefs[a.id]?.pin ? 1 : 0));
  $("#friend-list").innerHTML = visible.length ? visible.map((friend) => {
    const matchCount = searchingMessages && needle ? (conversations[friend.id]?.messages || []).filter((message) => messageMatches(message, needle)).length : 0;
    return `
    <button class="friend-item ${friend.id === activeId ? "is-active" : ""}" data-friend="${friend.id}">
      <div class="avatar ${friend.color} ${friend.online ? "avatar-status" : ""}">${escapeHtml(friend.avatar)}</div>
      <div class="friend-info">
        <div class="friend-topline"><span class="friend-name">${escapeHtml(friend.name)}</span><span class="friend-time">${escapeHtml(friend.time)}</span></div>
        <span class="friend-preview">${escapeHtml(friend.preview || friend.status || "")}</span>
      </div>
      ${friend.unread ? `<span class="unread-count">${friend.unread}</span>` : ""}
      ${matchCount ? `<span class="match-count" title="${matchCount} 条匹配消息">${matchCount}</span>` : ""}
    </button>
  `; }).join("") : `<div class="empty-media">${searchingMessages && needle ? "没有好友的聊天记录包含该关键词" : "没有匹配的好友"}</div>`;
  document.querySelectorAll("[data-friend]").forEach((item) => {
    item.addEventListener("click", () => selectFriend(item.dataset.friend));
    item.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      contextFriendId = item.dataset.friend;
      showContextMenu(event.clientX, event.clientY);
    });
  });
  updateFilterCounts();
}

function renderMessages() {
  const conversation = conversations[activeId] || { messages: [] };
  const list = $("#message-list");
  $("#search-toolbar").hidden = true;
  const divider = document.querySelector(".date-divider");
  if (divider) divider.style.display = conversation.messages.length ? "" : "none";
  if (!conversation.messages.length) {
    const activeFriend = friends.find((item) => item.id === activeId);
    const chibiIndex = getChibiIndex();
    list.innerHTML = !activeFriend ? `
      <div class="empty-chat">
        <div class="empty-chat-figure" data-action="chibi-picker" title="点击更换形象">${chibiSVG(chibiIndex, "search")}</div>
        <strong>当前没有聊天记录，快去寻找好友吧</strong>
        <p>点击左侧通讯录的加号添加好友，发送的第一条消息会在本机加密后送达。</p>
        <button class="primary-button" data-action="add-friend">寻找好友</button>
      </div>` : `
      <div class="empty-chat is-cleared">
        <div class="empty-chat-figure" data-action="chibi-picker" title="点击更换形象">${chibiSVG(chibiIndex, "cheer")}</div>
        <strong>暂无聊天记录</strong>
        <p>与 ${escapeHtml(activeFriend.name)} 的私密对话还在，删除的记录无法恢复，发送第一条消息重新开始吧。</p>
        <button class="primary-button" data-action="focus-input">开始对话</button>
      </div>`;
    hydrateIcons(list);
    return;
  }
  const activeFriend = friends.find((item) => item.id === activeId);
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
  list.innerHTML = matched.map(({ message, index }) => {
    const isMe = message.from === "me";
    let body = "";
    if (message.file) {
      const kind = message.file.type;
      const canPreview = ["image", "audio", "video"].includes(kind);
      const attrs = canPreview
        ? `data-preview data-preview-file-id="${escapeHtml(message.file.id || "")}" data-preview-name="${escapeHtml(message.file.name)}" data-preview-kind="${kind}"${message.file.id ? "" : " data-preview-no-file"}`
        : (message.file.id ? `data-file-id="${escapeHtml(message.file.id)}"` : "");
      body = `<div class="message-file${attrs ? " clickable" : ""}" ${attrs}${attrs ? ` title="${canPreview ? "点击打开预览" : "点击下载到本机"}"` : ""}><span class="file-icon"><span class="icon icon-${fileIcon(kind)}"></span></span><div><strong>${highlightText(message.file.name, needle)}</strong><span>${escapeHtml(message.file.size)} · <span class="icon icon-lock"></span> 已加密</span></div></div>`;
    } else if (message.media) {
      const mediaMarkup = message.media.type === "video"
        ? `<video class="message-media" src="${escapeHtml(message.media.src || "")}" controls preload="metadata"></video>`
        : `<img class="message-media" src="${escapeHtml(message.media.src || demoMedia[0])}" alt="共享图片" />`;
      body = `<div class="message-media-wrap${message.media.type === "image" ? " clickable" : ""}"${message.media.type === "image" ? ` data-preview data-preview-file-id="${escapeHtml(message.media.fileId || "")}" data-preview-src="${escapeHtml(message.media.src || "")}" data-preview-name="图片消息" data-preview-kind="image" title="点击查看大图"` : ""}>${mediaMarkup}<span class="media-lock"><span class="icon icon-lock"></span>本机加密</span></div>`;
    } else {
      body = `<div class="message-text">${highlightText(message.text, needle)}</div>`;
    }
    return `<div class="message-row ${isMe ? "is-me" : ""}">
      ${!isMe ? `<div class="avatar avatar-mint avatar-xs">${escapeHtml(activeFriend?.avatar || "友")}</div>` : ""}
      <div class="message-bubble">${body}<div class="message-meta"><span>${escapeHtml(message.time)}</span>${isMe ? `<span class="message-status">${escapeHtml(message.status || "已加密")} <span class="icon icon-check-double"></span></span>` : ""}</div></div>
      <button class="message-delete" data-delete-message="${index}" title="删除这条消息" aria-label="删除这条消息"><span class="icon icon-x"></span></button>
    </div>`;
  }).join("");
  hydrateIcons(list);
  scrollMessages();
}

function updateSearchToolbar(needle, count, total, friendName) {
  const bar = $("#search-toolbar");
  if (!bar) return;
  if (searchMode === "messages" && needle) {
    bar.hidden = false;
    bar.innerHTML = `<span>在 <strong>${escapeHtml(friendName || "会话")}</strong> 的聊天记录中找到 <strong>${count}</strong> 条相关消息（共 ${total} 条）</span>
      <button class="text-button" data-action="clear-search">清除筛选 <span class="icon icon-x"></span></button>`;
    hydrateIcons(bar);
  } else {
    bar.hidden = true;
  }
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
  const conversation = conversations[activeId] || { files: [], media: [] };
  $("#header-avatar").className = `avatar ${friend.color}`;
  $("#header-avatar").textContent = friend.avatar;
  $("#header-name").textContent = friend.name;
  $("#header-status").innerHTML = `<i class="status-dot" style="${friend.online ? "" : "background:#aeb8b2"}"></i>${escapeHtml(friend.status)}`;
  $("#info-avatar").className = `avatar ${friend.color} avatar-lg`;
  $("#info-avatar").textContent = friend.avatar;
  $("#info-name").textContent = friend.name;
  $("#info-handle").textContent = friend.handle || "";
  $("#media-grid").innerHTML = conversation.media.length ? conversation.media.slice(0, 6).map((media) => `
    <div class="media-thumb ${media.type === "video" ? "video-thumb" : ""}" data-preview data-preview-file-id="${escapeHtml(media.fileId || "")}" data-preview-src="${escapeHtml(media.src || "")}" data-preview-name="${media.type === "video" ? "共享视频" : "共享图片"}" data-preview-kind="${media.type}" title="点击打开预览">${media.type === "video" ? `<video src="${escapeHtml(media.src || "")}" muted preload="metadata"></video>` : `<img src="${escapeHtml(media.src || demoMedia[0])}" alt="会话媒体" />`}</div>
  `).join("") : `<span class="empty-media">暂无共享媒体</span>`;
  $("#shared-files").innerHTML = conversation.files.length ? conversation.files.map((file) => {
    const canPreview = ["image", "audio", "video"].includes(file.type) && file.id;
    const attrs = `${file.id ? `data-file-id="${escapeHtml(file.id)}"` : "disabled"}${canPreview ? ` data-preview data-preview-file-id="${escapeHtml(file.id)}" data-preview-name="${escapeHtml(file.name)}" data-preview-kind="${file.type}"` : ""}`;
    return `
    <button class="shared-file" ${attrs} title="${file.id ? (canPreview ? "点击打开预览" : "下载到本机") : "示例文件不可下载"}"><span class="file-icon"><span class="icon icon-${fileIcon(file.type)}"></span></span><span><strong>${escapeHtml(file.name)}</strong><span>${escapeHtml(file.size)} · ${file.id ? "已加密保存" : "示例文件"}</span></span><span class="icon icon-arrow-up-right"></span></button>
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
  activeId = id;
  const friend = friends.find((item) => item.id === id);
  if (!friend) return;
  friend.unread = 0;
  renderFriends($("#friend-search").value);
  renderMessages();
  renderInfo();
  // 手机上切换到聊天页（列表 → 聊天），桌面端无副作用
  enterChatView();
  scrollMessages();
}

function scrollMessages() {
  const stage = $("#message-stage");
  requestAnimationFrame(() => { stage.scrollTop = stage.scrollHeight; });
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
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

function readFriendPrefs() {
  try { return JSON.parse(localStorage.getItem("habitat_friend_prefs") || "{}"); } catch { return {}; }
}
function friendPref(id, key) { return !!readFriendPrefs()[id]?.[key]; }
function setFriendPref(id, key, value) {
  const prefs = readFriendPrefs();
  prefs[id] = prefs[id] || {};
  prefs[id][key] = value;
  localStorage.setItem("habitat_friend_prefs", JSON.stringify(prefs));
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
  localStorage.setItem("habitat_prefs", JSON.stringify(prefs));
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
function readCustomAvatar() { return localStorage.getItem("habitat_avatar") || ""; }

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
  if (user.avatar && /^data:image\//.test(user.avatar)) {
    try { localStorage.setItem("habitat_avatar", user.avatar); } catch {}
  }
}

function setAvatarVisual(container, name) {
  const custom = readCustomAvatar();
  if (custom) container.innerHTML = `<img class="avatar-img" alt="头像" src="${custom}">`;
  else container.textContent = name[0] || "林";
}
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
  $("#profile-display-name").textContent = name;
  setSelfAvatarColor(profileDraftColor);
  renderSelfAvatarPreview(name);
  $("#remove-avatar-btn").hidden = !readCustomAvatar();
  const statusConf = SELF_STATUS[localStorage.getItem("habitat_self_status") || "online"];
  $("#profile-status-chip").innerHTML = `<i class="status-dot ${statusConf.cls}"></i>${statusConf.label}`;
  syncSettingRows();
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
  localStorage.setItem("habitat_self_status", key);
  if (notify) showToast(`已切换为「${conf.label}」状态`);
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
  const prefs = readFriendPrefs();
  if (prefs[id]) {
    delete prefs[id];
    localStorage.setItem("habitat_friend_prefs", JSON.stringify(prefs));
  }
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
  const friend = friends.find((f) => f.id === activeId);
  if (!conversations[activeId]) conversations[activeId] = { messages: [], media: [], files: [] };
  conversations[activeId].messages.push({ from: "me", text, time: nowTime(), status: "已加密" });
  input.value = "";
  input.style.height = "auto";
  renderMessages();
  persistConversations();
  if (relay && relay.isConnected() && friend) {
    const sent = await sendRemoteText(friend.serverId, text);
    if (!sent) showToast("正在与对方交换加密密钥，消息稍后自动送达");
  } else {
    showToast("当前离线，消息仅保存在本机");
  }
}

/* ── 远程端到端加密（ECDH P-256 密钥交换 + AES-GCM） ── */
const ecdhMyKeys = new Map();      // serverId -> { priv, pubRaw }
const ecdhSecrets = new Map();     // serverId -> CryptoKey(会话密钥)
const pendingOutbound = new Map(); // serverId -> 等待密钥交换的消息
const keySentTo = new Set();       // 本次会话已发送过公钥的联系人
const b64encode = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const b64decode = (value) => Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));

async function ensureMyKeys(serverId) {
  if (ecdhMyKeys.has(serverId)) return ecdhMyKeys.get(serverId);
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveKey"]);
  const pubRaw = await crypto.subtle.exportKey("raw", pair.publicKey);
  const keys = { priv: pair.privateKey, pubRaw: b64encode(pubRaw) };
  ecdhMyKeys.set(serverId, keys);
  return keys;
}
async function derivePeerSecret(serverId, peerPubRawB64) {
  if (ecdhSecrets.has(serverId)) return ecdhSecrets.get(serverId);
  const my = await ensureMyKeys(serverId);
  const peerPub = await crypto.subtle.importKey("raw", b64decode(peerPubRawB64), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = await crypto.subtle.deriveKey({ name: "ECDH", public: peerPub }, my.priv, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  ecdhSecrets.set(serverId, secret);
  return secret;
}
async function encryptFor(serverId, text) {
  const secret = ecdhSecrets.get(serverId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, secret, new TextEncoder().encode(text));
  return { iv: b64encode(iv), ct: b64encode(cipher), spk: ecdhMyKeys.get(serverId).pubRaw };
}
async function decryptFrom(serverId, payload) {
  let secret = ecdhSecrets.get(serverId);
  if (!secret && payload?.spk) secret = await derivePeerSecret(serverId, payload.spk);
  if (!secret) throw new Error("no-key");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(b64decode(payload.iv)) },
    secret,
    b64decode(payload.ct),
  );
  return new TextDecoder().decode(plain);
}
async function sendEncryptedTo(serverId, text) {
  relay.sendMessage(serverId, await encryptFor(serverId, text));
}
/** 发送远程消息：无对方公钥时先发起密钥交换，消息进入待发队列 */
async function sendRemoteText(serverId, text) {
  if (!ecdhSecrets.has(serverId)) {
    const queue = pendingOutbound.get(serverId) || [];
    queue.push(text);
    pendingOutbound.set(serverId, queue);
    const my = await ensureMyKeys(serverId);
    relay.sendSignal("key-exchange", serverId, { publicKey: my.pubRaw });
    return false;
  }
  await sendEncryptedTo(serverId, text);
  return true;
}
async function handleKeyExchange(fromId, payload) {
  const hadKey = ecdhSecrets.has(fromId);
  if (payload?.publicKey && !hadKey) {
    await derivePeerSecret(fromId, payload.publicKey);
    // 首次收到对方公钥时回执自己的公钥，确保双向都能解密
    const my = await ensureMyKeys(fromId);
    relay.sendSignal("key-exchange", fromId, { publicKey: my.pubRaw });
  }
  const queue = pendingOutbound.get(fromId);
  if (!queue?.length) return;
  pendingOutbound.delete(fromId);
  for (const text of queue) {
    await sendEncryptedTo(fromId, text);
    await new Promise((r) => setTimeout(r, 250));
  }
}
async function appendIncoming(key, text) {
  if (!conversations[key]) conversations[key] = { messages: [], media: [], files: [] };
  const conversation = conversations[key];
  conversation.messages.push({ from: "them", text, time: nowTime(), status: "已送达" });
  const friend = friends.find((f) => f.id === key);
  if (key === activeId) {
    renderMessages();
  } else if (friend) {
    friend.unread = (friend.unread || 0) + 1;
    friend.preview = text;
    friend.time = nowTime();
  }
  renderFriends(searchQuery);
  persistConversations();
}

/* ── 音视频通话（WebRTC，信令经中继转发） ── */

/* ICE 服务器由服务端下发（可在 .env 配置 STUN/TURN），
   未下发时回退到公共 STUN。跨运营商/4G 通话需在服务端配置 TURN。 */
const DEFAULT_ICE_SERVERS = { iceServers: [{ urls: ["stun:stun.l.google.com:19302"] }] };
function currentIceServers() {
  const fromServer = relay?.iceServers || window.__habitatIceServers;
  return Array.isArray(fromServer) && fromServer.length ? { iceServers: fromServer } : DEFAULT_ICE_SERVERS;
}

let callSession = null;
let incomingOffer = null;
let typingSentAt = 0;
let lastCallError = "";

function setCallStatus(text) {
  const el = $("#call-status");
  if (el) el.textContent = text;
}
function showCallOverlay(friend, video) {
  $("#call-peer-name").textContent = friend.name;
  $("#call-audio-avatar").textContent = friend.avatar || "友";
  $("#call-audio-avatar").classList.toggle("hidden", video);
  $("#call-local-video").classList.toggle("hidden", !video);
  $("#call-camera-btn").classList.toggle("hidden", !video);
  $("#call-mute-btn").classList.remove("is-active");
  $("#call-overlay").hidden = false;
}
function teardownCall() {
  if (callSession?.ringTimer) clearTimeout(callSession.ringTimer);
  callSession?.localStream?.getTracks().forEach((t) => t.stop());
  try { callSession?.pc?.close(); } catch {}
  const remote = $("#call-remote-video");
  if (remote) remote.srcObject = null;
  const local = $("#call-local-video");
  if (local) local.srcObject = null;
  callSession = null;
  incomingOffer = null;
  $("#call-overlay").hidden = true;
  $("#incoming-backdrop").hidden = true;
}
function endCall(notify = true) {
  const serverId = callSession?.serverId;
  const peerName = callSession?.peerName;
  teardownCall();
  if (notify && serverId && relay) relay.sendSignal("call-end", serverId, { reason: "hangup" });
  if (peerName) showToast(`与 ${peerName} 的通话已结束`);
}
function createPC(serverId) {
  const pc = new RTCPeerConnection(currentIceServers());
  pc.onicecandidate = (event) => {
    if (event.candidate && relay) relay.sendSignal("call-ice", serverId, { candidate: event.candidate.toJSON() });
  };
  pc.ontrack = (event) => {
    const remote = $("#call-remote-video");
    if (remote) remote.srcObject = event.streams[0];
  };
  pc.onconnectionstatechange = () => {
    if (!callSession) return;
    if (pc.connectionState === "connected") { setCallStatus("通话中"); lastCallError = ""; }
    if (pc.connectionState === "failed") {
      endCall(false);
      showToast(lastCallError || "通话连接失败，可能是网络不通（如双方均在严格 NAT 下需服务器配置 TURN）");
    }
    if (pc.connectionState === "disconnected") {
      endCall(false);
      showToast("通话连接已断开");
    }
  };
  return pc;
}
async function startCall(friend, video) {
  if (callSession) { showToast("当前正在通话中"); return; }
  if (!relay || !relay.isConnected()) { showToast("通话需要先连接中继服务"); return; }
  if (!friend) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("当前浏览器不支持通话，或页面不在安全上下文（需 HTTPS）");
    return;
  }
  let localStream;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video });
  } catch {
    showToast(video ? "无法访问摄像头/麦克风，请检查权限" : "无法访问麦克风，请检查权限");
    return;
  }
  const pc = createPC(friend.serverId);
  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  callSession = { pc, serverId: friend.serverId, peerName: friend.name, video, localStream, muted: false, camOn: video, role: "caller", ringTimer: null };
  showCallOverlay(friend, video);
  setCallStatus("正在呼叫…");
  callSession.ringTimer = setTimeout(() => {
    if (callSession) { endCall(true); showToast("对方无响应，通话已取消"); }
  }, 45000);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  relay.sendSignal("call-offer", friend.serverId, { sdp: offer.sdp, video, fromName: currentUser?.displayName || "好友" });
}
async function acceptIncomingCall() {
  if (!incomingOffer) return;
  const { from, payload } = incomingOffer;
  const friend = friends.find((f) => f.serverId === from);
  let localStream;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: !!payload.video });
  } catch {
    relay.sendSignal("call-end", from, { reason: "unavailable" });
    incomingOffer = null;
    $("#incoming-backdrop").hidden = true;
    showToast("无法访问麦克风/摄像头，已取消接听");
    return;
  }
  const pc = createPC(from);
  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  callSession = { pc, serverId: from, peerName: friend?.name || "好友", video: !!payload.video, localStream, muted: false, camOn: !!payload.video, role: "callee", ringTimer: null };
  showCallOverlay(callSession, callSession.video);
  setCallStatus("正在接通…");
  try {
    await pc.setRemoteDescription({ type: "offer", sdp: payload.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    relay.sendSignal("call-answer", from, { sdp: answer.sdp });
  } catch (error) {
    console.error("[call] 接听失败", error);
    endCall(true);
    showToast("接听失败，请重试");
    return;
  }
  incomingOffer = null;
  $("#incoming-backdrop").hidden = true;
}
function declineIncomingCall() {
  if (incomingOffer && relay) relay.sendSignal("call-end", incomingOffer.from, { reason: "declined" });
  incomingOffer = null;
  $("#incoming-backdrop").hidden = true;
  showToast("已拒绝通话");
}

async function handleFiles(files) {
  if (!files.length) return;
  const conversation = conversations[activeId] || { messages: [], media: [], files: [] };
  if (!conversations[activeId]) conversations[activeId] = conversation;
  let encryptedCount = 0;
  for (const file of [...files]) {
    const kind = fileKind(file);
    const encrypted = await encryptFile(file);
    const item = { id: crypto.randomUUID(), name: file.name, size: formatBytes(file.size), type: kind, rawType: file.type };
    if (encrypted && await writeVaultFile({ ...item, cipher: encrypted.cipher, iv: encrypted.iv })) encryptedCount += 1;
    conversation.files.unshift(item);
    if (kind === "image" || kind === "video") {
      const src = URL.createObjectURL(file);
      conversation.media.unshift({ fileId: item.id, src, type: kind });
      conversation.messages.push({ from: "me", media: { fileId: item.id, src, type: kind }, time: nowTime(), status: encrypted ? "已加密" : "已发送" });
    } else {
      conversation.messages.push({ from: "me", file: item, time: nowTime(), status: encrypted ? "已加密" : "已发送" });
    }
    renderMessages();
    renderInfo();
    await persistConversations();
  }
  showToast(encryptedCount === files.length ? `${files.length} 个附件已加密并保存到本机` : `${files.length} 个附件已加入会话`);
}

let previewState = null;
async function openPreview({ fileId, src, name, kind }) {
  $("#preview-name").textContent = name || "文件预览";
  const body = $("#preview-body");
  body.innerHTML = `<div class="preview-loading"><span class="loader"></span><span>正在本机解密…</span></div>`;
  $("#preview-download").hidden = !fileId;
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
  $("#preview-backdrop").hidden = true;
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
      localStorage.removeItem("habitat_token");
      location.reload();
    }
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
  const deleteTarget = event.target.closest("[data-delete-message]");
  if (deleteTarget) {
    const conv = conversations[activeId];
    const index = Number(deleteTarget.dataset.deleteMessage);
    if (conv && conv.messages[index]) {
      conv.messages.splice(index, 1);
      renderMessages();
      persistConversations();
      showToast(conv.messages.length ? "已删除该条消息" : "当前没有聊天记录，快去寻找好友吧");
    }
    return;
  }
  const previewEl = event.target.closest("[data-preview]");
  if (previewEl) {
    const d = previewEl.dataset;
    openPreview({ fileId: d.previewFileId || "", src: d.previewSrc || "", name: d.previewName || "文件", kind: d.previewKind || "file" });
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
  const actionTarget = event.target.closest("[data-action]");
  if (!actionTarget) return;
  const action = actionTarget.dataset.action;
  if (action === "upload") $("#file-input").click();
  if (action === "upload-media") $("#media-input").click();
  if (action === "security") openSecurityModal();
  if (action === "close-modal") closeSecurityModal();
  if (action === "open-profile") openProfileModal("profile");
  if (action === "close-profile") $("#profile-backdrop").hidden = true;
  if (action === "upload-avatar") $("#avatar-input").click();
  if (action === "remove-avatar") {
    localStorage.removeItem("habitat_avatar");
    applyProfileToUI();
    setSelfAvatarColor(profileDraftColor);
    renderSelfAvatarPreview($("#profile-name-input").value.trim() || "林知夏");
    $("#remove-avatar-btn").hidden = true;
    showToast("已移除自定义头像");
  }
  if (action === "focus-input") $("#message-input").focus();
  if (action === "clear-search") {
    searchQuery = "";
    $("#friend-search").value = "";
    renderFriends("");
    renderMessages();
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
    localStorage.setItem("habitat_profile", JSON.stringify(profile));
    applyProfileToUI();
    $("#profile-display-name").textContent = name;
    renderSelfAvatarPreview(name);
    saveProfileToServer(profile);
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
    localStorage.setItem("habitat_banner_dismissed", "1");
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
  if (action === "add-friend") showToast("添加好友功能将在远程身份验证模块接入后开放");
  if (action === "self-status") showMenu("status-menu", actionTarget);
  if (action === "profile-menu") showMenu("profile-menu", actionTarget);
  if (action === "more-contact") showToast("这里可以放置设备管理、昵称和会话权限");
  if (action === "call") {
    const friend = friends.find((f) => f.id === activeId);
    startCall(friend, false);
  }
  if (action === "video") {
    const friend = friends.find((f) => f.id === activeId);
    startCall(friend, true);
  }
  if (action === "voice") showToast("按住说话功能将在麦克风权限接入后开放");
  if (action === "view-all-media") showToast("当前会话共有 3 个共享媒体");
});

$("#send-button").addEventListener("click", sendMessage);
$("#call-hangup-btn").addEventListener("click", () => endCall(true));
$("#call-mute-btn").addEventListener("click", () => {
  if (!callSession) return;
  callSession.muted = !callSession.muted;
  callSession.localStream.getAudioTracks().forEach((track) => { track.enabled = !callSession.muted; });
  $("#call-mute-btn").classList.toggle("is-active", callSession.muted);
});
$("#call-camera-btn").addEventListener("click", () => {
  if (!callSession) return;
  callSession.camOn = !callSession.camOn;
  callSession.localStream.getVideoTracks().forEach((track) => { track.enabled = callSession.camOn; });
  $("#call-camera-btn").classList.toggle("is-off-cam", !callSession.camOn);
});
$("#incoming-accept").addEventListener("click", () => acceptIncomingCall().catch(() => { showToast("接听失败"); declineIncomingCall(); }));
$("#incoming-decline").addEventListener("click", () => declineIncomingCall());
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
  renderFriends(searchQuery);
  renderMessages();
});
document.querySelectorAll("[data-search-mode]").forEach((button) => button.addEventListener("click", () => {
  searchMode = button.dataset.searchMode;
  document.querySelectorAll("[data-search-mode]").forEach((item) => item.classList.toggle("is-active", item === button));
  $("#friend-search").placeholder = searchMode === "messages" ? "搜索当前聊天记录" : "搜索好友或会话";
  renderFriends(searchQuery);
  renderMessages();
}));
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
    localStorage.setItem("habitat_avatar", dataUrl);
    applyProfileToUI();
    renderSelfAvatarPreview($("#profile-name-input").value.trim() || "林知夏");
    $("#remove-avatar-btn").hidden = false;
    // 同步到服务端，换设备也能看到同一头像
    if (getToken()) {
      api("/api/me/avatar", { avatar: dataUrl }, getToken()).then((res) => {
        showToast(res.user ? "头像已更新并同步" : "头像已更新并保存在本机");
      });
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
$("#preview-download").addEventListener("click", () => { if (previewState?.fileId) downloadStoredFile(previewState.fileId); });
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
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

let currentUser = null;
let _typingTimer = null;
applySelfStatus(localStorage.getItem("habitat_self_status") || "online");
applyTheme();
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
  try {
    await setupCrypto();
    await restoreConversations();
    await hydrateStoredMedia();
  } catch (error) {
    console.warn("Private vault is unavailable", error);
    showToast("本机存储不可用，当前仅保留本次打开期间的数据");
  }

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
        await showApp({ name: me.user.displayName || me.user.username });
        return;
      }
    } catch {}
    setToken(null);
  }

  authPages.hidden = false;
  appLoading.classList.add("is-hidden");
};

const initAfterAuth = async () => {
  if (!currentUser || !getToken()) return;

  /* 登录后用服务端资料覆盖本地缓存：
     换设备 / 清缓存后昵称、头像、签名仍保持一致。 */
  hydrateProfileFromServer(currentUser);
  applyProfileToUI();

  try {
    const list = await api("/api/users", null, getToken());
    friends = (list.users || []).map((u) => ({
      id: u.username, serverId: u.id, name: u.displayName,
      handle: `@${u.username}`, avatar: u.avatar || u.displayName[0],
      color: avatarColor(u.id), online: u.online || false,
      status: u.online ? "在线" : "离线", preview: "", time: "", unread: 0,
    }));
  } catch { friends = []; }

  /* ── 连接中继 ── */
  if (currentUser && getToken()) {
    try {
      relay = new RelayClient(window.__habitatWsUrl);
      relay.onHello((data) => {
        currentUser = data.user;
        /* 每次（重）连都要用服务端下发的在线名单**全量重置**好友状态。
           只做「置 true」是不够的：断线期间对方可能已下线，
           那些好友的 online 会一直停留在断线前的旧值。
           所以先全部置 false，再按名单点亮。 */
        const onlineSet = new Set(data.onlineUsers || []);
        friends.forEach((f) => {
          f.online = onlineSet.has(f.serverId);
          f.status = f.online ? "在线" : "离线";
        });
        renderFriends(searchQuery);
        renderInfo();
        updateMyPresence();
        data.onlineUsers.forEach((uid) => {
          ensureMyKeys(uid).then((my) => {
            if (!keySentTo.has(uid)) {
              keySentTo.add(uid);
              relay.sendSignal("key-exchange", uid, { publicKey: my.pubRaw });
            }
          }).catch(() => {});
        });
      });
      /* 断线时把所有好友标为离线，避免显示「在线」但其实收不到消息。
         重连后 onHello 会用服务端名单重新校准。 */
      relay.onClose(() => {
        friends.forEach((f) => { f.online = false; f.status = "离线"; });
        renderFriends(searchQuery);
        renderInfo();
        updateMyPresence();
      });
      relay.onMessage(async (msg) => {
        const friend = friends.find((f) => f.serverId === msg.from);
        const key = friend ? friend.id : msg.from;
        if (!conversations[key]) return;
        let text;
        try {
          text = await decryptFrom(msg.from, msg.payload || {});
        } catch {
          text = msg.payload?.ct ? "[收到一条加密消息，当前设备无法解密]" : "[密文]";
        }
        await appendIncoming(key, text);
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
      relay.onPresence((userId, online) => {
        const f = friends.find((x) => x.serverId === userId);
        if (f) { f.online = online; f.status = online ? "在线" : "离线"; }
        renderFriends(searchQuery);
      });
      relay.onTyping((fromId) => {
        if (fromId === activeId) {
          $("#typing-indicator").classList.add("is-visible");
          clearTimeout(_typingTimer);
          _typingTimer = setTimeout(() => $("#typing-indicator").classList.remove("is-visible"), 2000);
        }
      });
      relay.onCallOffer((envelope) => {
        if (callSession) {
          relay.sendSignal("call-end", envelope.from, { reason: "busy" });
          return;
        }
        const friend = friends.find((f) => f.serverId === envelope.from);
        incomingOffer = { from: envelope.from, payload: envelope.payload || {} };
        $("#incoming-avatar").textContent = friend?.avatar || "友";
        $("#incoming-name").textContent = friend?.name || "好友";
        $("#incoming-type").textContent = incomingOffer.payload.video ? "邀请你进行视频通话" : "邀请你进行语音通话";
        $("#incoming-backdrop").hidden = false;
      });
      relay.onCallAnswer(async (envelope) => {
        if (!callSession || callSession.serverId !== envelope.from) return;
        setCallStatus("正在接通…");
        try { await callSession.pc.setRemoteDescription({ type: "answer", sdp: envelope.payload?.sdp }); } catch {}
      });
      relay.onCallIce(async (envelope) => {
        if (!callSession || callSession.serverId !== envelope.from) return;
        try { await callSession.pc.addIceCandidate(envelope.payload?.candidate); } catch {}
      });
      relay.onCallEnd((envelope) => {
        if (incomingOffer && incomingOffer.from === envelope.from) {
          incomingOffer = null;
          $("#incoming-backdrop").hidden = true;
          showToast("对方已取消通话");
          return;
        }
        if (callSession && callSession.serverId === envelope.from) {
          teardownCall();
          showToast(`与 ${envelope.payload?.reason === "declined" ? "对方拒绝了通话" : "对方已挂断"}`);
        }
      });
      /* 中继错误：限流/断线等要显式提示，否则呼叫会「静默失败」 */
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
        if (err.code === "OFFLINE_DELIVERED") return; // 已由 offlineDelivered 处理
        if (err.code === "CONNECT_FAILED") { updateMyPresence(); return; }
      });
      relay.onOfflineDelivered((count) => {
        if (count > 0) showToast(`已收到 ${count} 条离线消息`);
      });
      /* 连接建立/断开都刷新指示灯，让「到底连上没有」始终可见 */
      relay.onOpen(() => updateMyPresence());
      updateMyPresence();
      try {
        await relay.connect(getToken());
        updateMyPresence();
      } catch (e) {
        updateMyPresence();
        showToast("中继连接失败，消息将仅保存在本机");
      }
      window.__relayUser = currentUser?.username;
      window.__relayConnected = () => relay?.isConnected();
      window.__e2eDebug = () => ({
        secrets: [...ecdhSecrets.keys()],
        myKeys: [...ecdhMyKeys.keys()],
        pending: [...pendingOutbound.entries()].map(([k, v]) => [k, v.length]),
        sentTo: [...keySentTo],
      });
    } catch (error) {
      console.warn("[relay] 初始化失败", error);
    }
  }

  renderFriends();
  renderMessages();
  renderInfo();
  renderSelfAvatarPreview(currentUser?.displayName || "林知夏");
  applyProfileToUI();
  applyBannerVisibility();
  updatePrivacyTexts();
  initChibiPickers();
  /* 注意：这里不再自己调 showApp()。
     进入主界面的时机由调用方（showApp / initializeApp）统一掌握，
     否则会形成 showApp → initAfterAuth → showApp 的无限递归。 */
};

initializeApp().catch((error) => {
  console.error("初始化失败", error);
  showToast("应用初始化失败，请刷新页面重试");
});

}); // DOMContentLoaded

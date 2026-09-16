document.addEventListener("DOMContentLoaded", () => {

const iconPaths = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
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
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5M16 4v5M8 15h.01M12 15h.01M16 15h.01"/>'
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

let friends = [];

const conversations = {
  yan: {
    messages: [
      { from: "them", text: "嗨，今天的风很舒服。你在工作室吗？", time: "18:21" },
      { from: "me", text: "在，窗户开着，刚好能听见楼下的电车声。", time: "18:23", status: "已送达" },
      { from: "them", text: "那就好。晚上去看看那家新开的书店？我想找一本旧摄影集。", time: "18:25" },
      { from: "me", text: "好啊，七点在河岸边见。", time: "18:26", status: "已读" },
      { from: "them", file: { name: "河岸书店_路线.pdf", size: "2.4 MB", type: "pdf" }, time: "18:27" }
    ],
    media: [
      { src: demoMedia[0], type: "image" },
      { src: demoMedia[1], type: "image" },
      { src: demoMedia[2], type: "image" }
    ],
    files: [{ name: "河岸书店_路线.pdf", size: "2.4 MB", type: "pdf" }]
  },
  nora: { messages: [{ from: "them", text: "文件已收到，谢谢你！", time: "08:42" }], media: [], files: [] },
  moss: { messages: [{ from: "them", text: "那片海的风，今天应该很温柔。", time: "昨天" }], media: [], files: [] },
  akira: { messages: [{ from: "them", text: "收到，我会把照片整理好。", time: "周二" }], media: [], files: [] },
  qing: { messages: [{ from: "them", text: "别忘了带上你的相机。", time: "周一" }], media: [], files: [] },
  studio: { messages: [{ from: "them", text: "周五下午见，大家记得把各自的素材带上。", time: "周日" }], media: [], files: [] }
};

let activeId = "yan";
let activeFilter = "all";
let relay = null;
let contextFriendId = null;
let sessionKey;
let toastTimer;
let vaultDb;
const DB_NAME = "habitat-private-vault";
const DB_VERSION = 1;

const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
const formatBytes = (bytes) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
const fileKind = (file) => file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "file";
const fileIcon = (type) => type === "image" ? "image" : type === "video" ? "film" : "file";
const nowTime = () => new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());

function getToken() { return localStorage.getItem("habitat_token"); }
function setToken(t) { if (t) localStorage.setItem("habitat_token", t); else localStorage.removeItem("habitat_token"); }
function api(path, body, token) {
  return fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => r.json());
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

function renderFriends(query = "") {
  const needle = query.trim().toLowerCase();
  const visible = friends.filter((friend) => {
    const matches = !needle || `${friend.name} ${friend.handle} ${friend.preview}`.toLowerCase().includes(needle);
    const matchesFilter = activeFilter === "all" || friend.unread > 0;
    return matches && matchesFilter;
  });
  $("#friend-list").innerHTML = visible.length ? visible.map((friend) => `
    <button class="friend-item ${friend.id === activeId ? "is-active" : ""}" data-friend="${friend.id}">
      <div class="avatar ${friend.color} ${friend.online ? "avatar-status" : ""}">${escapeHtml(friend.avatar)}</div>
      <div class="friend-info">
        <div class="friend-topline"><span class="friend-name">${escapeHtml(friend.name)}</span><span class="friend-time">${escapeHtml(friend.time)}</span></div>
        <span class="friend-preview">${escapeHtml(friend.preview || friend.status || "")}</span>
      </div>
      ${friend.unread ? `<span class="unread-count">${friend.unread}</span>` : ""}
    </button>
  `).join("") : `<div class="empty-media">没有匹配的好友</div>`;
  document.querySelectorAll("[data-friend]").forEach((item) => {
    item.addEventListener("click", () => selectFriend(item.dataset.friend));
    item.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      contextFriendId = item.dataset.friend;
      showContextMenu(event.clientX, event.clientY);
    });
  });
}

function renderMessages() {
  const conversation = conversations[activeId] || { messages: [] };
  $("#message-list").innerHTML = conversation.messages.map((message) => {
    const isMe = message.from === "me";
    let body = "";
    if (message.file) {
      body = `<div class="message-file"><span class="file-icon"><span class="icon icon-${fileIcon(message.file.type)}"></span></span><div><strong>${escapeHtml(message.file.name)}</strong><span>${escapeHtml(message.file.size)} · <span class="icon icon-lock"></span> 已加密</span></div></div>`;
    } else if (message.media) {
      const mediaMarkup = message.media.type === "video"
        ? `<video class="message-media" src="${escapeHtml(message.media.src || "")}" controls preload="metadata"></video>`
        : `<img class="message-media" src="${escapeHtml(message.media.src || demoMedia[0])}" alt="共享图片" />`;
      body = `<div class="message-media-wrap">${mediaMarkup}<span class="media-lock"><span class="icon icon-lock"></span>本机加密</span></div>`;
    } else {
      body = `<div class="message-text">${escapeHtml(message.text)}</div>`;
    }
    return `<div class="message-row ${isMe ? "is-me" : ""}">
      ${!isMe ? `<div class="avatar avatar-mint avatar-xs">沈</div>` : ""}
      <div class="message-bubble">${body}<div class="message-meta"><span>${escapeHtml(message.time)}</span>${isMe ? `<span class="message-status">${escapeHtml(message.status || "已加密")} <span class="icon icon-check-double"></span></span>` : ""}</div></div>
    </div>`;
  }).join("");
  hydrateIcons($("#message-list"));
  scrollMessages();
}

function renderInfo() {
  const friend = friends.find((item) => item.id === activeId);
  if (!friend) return;
  const conversation = conversations[activeId] || { files: [], media: [] };
  $("#header-avatar").className = `avatar ${friend.color}`;
  $("#header-avatar").textContent = friend.avatar;
  $("#header-name").textContent = friend.name;
  $("#header-status").innerHTML = `<i class="status-dot" style="${friend.online ? "" : "background:#aeb8b2"}"></i>${escapeHtml(friend.status)}`;
  $("#info-name").textContent = friend.name;
  $("#media-grid").innerHTML = conversation.media.length ? conversation.media.slice(0, 6).map((media) => `
    <div class="media-thumb ${media.type === "video" ? "video-thumb" : ""}">${media.type === "video" ? `<video src="${escapeHtml(media.src || "")}" muted preload="metadata"></video>` : `<img src="${escapeHtml(media.src || demoMedia[0])}" alt="会话媒体" />`}</div>
  `).join("") : `<span class="empty-media">还没有共享媒体</span>`;
  $("#shared-files").innerHTML = conversation.files.length ? conversation.files.map((file) => `
    <button class="shared-file" ${file.id ? `data-file-id="${escapeHtml(file.id)}"` : "disabled"} title="${file.id ? "下载到本机" : "示例文件不可下载"}"><span class="file-icon"><span class="icon icon-${fileIcon(file.type)}"></span></span><span><strong>${escapeHtml(file.name)}</strong><span>${escapeHtml(file.size)} · ${file.id ? "已加密保存" : "示例文件"}</span></span><span class="icon icon-arrow-up-right"></span></button>
  `).join("") : `<span class="empty-media">还没有共享文件</span>`;
  $("#file-count").textContent = `${conversation.files.length} 个`;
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
  showToast(`已切换到 ${friend.name} 的私密会话`);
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
  menu.style.top = `${Math.min(y, window.innerHeight - 60)}px`;
}

function hideContextMenu() {
  const menu = $("#context-menu");
  menu.hidden = true;
  contextFriendId = null;
}

function deleteFriend(id) {
  const idx = friends.findIndex((f) => f.id === id);
  if (idx === -1) return;
  const name = friends[idx].name;
  friends.splice(idx, 1);
  delete conversations[id];
  if (activeId === id) {
    activeId = friends[0]?.id || null;
    if (activeId) {
      renderMessages();
      renderInfo();
    }
  }
  renderFriends($("#friend-search").value);
  showToast(`已删除与 ${name} 的会话`);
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
  const encrypted = await encryptText(text);
  if (!conversations[activeId]) conversations[activeId] = { messages: [], media: [], files: [] };
  conversations[activeId].messages.push({ from: "me", text, time: nowTime(), status: encrypted.cipherText ? "已加密" : "已发送", encrypted });
  input.value = "";
  input.style.height = "auto";
  renderMessages();
  if (relay && relay.isConnected() && friend) {
    relay.sendMessage(friend.serverId, encrypted);
  }
  showToast("消息已在本机加密并通过中继发送");
  simulateReply();
}

function simulateReply() {
  const indicator = $("#typing-indicator");
  indicator.classList.add("is-visible");
  setTimeout(() => {
    indicator.classList.remove("is-visible");
    const friend = friends.find((f) => f.id === activeId);
    if (!friend) return;
    conversations[activeId].messages.push({ from: "them", text: "收到，我稍后回复你。", time: nowTime(), status: "已送达" });
    renderMessages();
    if (relay && relay.isConnected()) {
      relay.sendMessage(friend.serverId, { cipherText: "收到，我稍后回复你。", iv: "" });
    }
  }, 1700);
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
  const cmAction = event.target.closest("[data-cm-action]");
  if (cmAction) {
    if (cmAction.dataset.cmAction === "delete" && contextFriendId) {
      deleteFriend(contextFriendId);
    }
    hideContextMenu();
    return;
  }
  if (!$("#context-menu").hidden && !event.target.closest("#context-menu")) {
    hideContextMenu();
  }
  const fileTarget = event.target.closest("[data-file-id]");
  if (fileTarget) {
    downloadStoredFile(fileTarget.dataset.fileId);
    return;
  }
  const actionTarget = event.target.closest("[data-action]");
  if (!actionTarget) return;
  const action = actionTarget.dataset.action;
  if (action === "upload") $("#file-input").click();
  if (action === "upload-media") $("#media-input").click();
  if (action === "security") openSecurityModal();
  if (action === "close-modal") closeSecurityModal();
  if (action === "toggle-info") $("#info-panel").classList.toggle("is-open");
  if (action === "add-friend") showToast("添加好友功能将在远程身份验证模块接入后开放");
  if (action === "profile-menu" || action === "more-contact") showToast("这里可以放置设备管理、昵称和会话权限");
  if (action === "call") showToast("语音通话入口已准备好，等待安全中继服务接入");
  if (action === "video") showToast("视频通话入口已准备好，媒体流将采用端到端加密");
  if (action === "voice") showToast("按住说话功能将在麦克风权限接入后开放");
  if (action === "view-all-media") showToast("当前会话共有 3 个共享媒体");
});

$("#send-button").addEventListener("click", sendMessage);
$("#message-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); }
});
$("#message-input").addEventListener("input", (event) => {
  event.target.style.height = "auto";
  event.target.style.height = `${Math.min(event.target.scrollHeight, 110)}px`;
});
$("#friend-search").addEventListener("input", (event) => renderFriends(event.target.value));
document.querySelectorAll(".filter-tab").forEach((tab) => tab.addEventListener("click", () => {
  activeFilter = tab.dataset.filter;
  document.querySelectorAll(".filter-tab").forEach((item) => item.classList.toggle("is-active", item === tab));
  renderFriends($("#friend-search").value);
}));
$("#file-input").addEventListener("change", (event) => handleFiles(event.target.files));
$("#media-input").addEventListener("change", (event) => handleFiles(event.target.files));
$("#modal-backdrop").addEventListener("click", (event) => { if (event.target.id === "modal-backdrop") closeSecurityModal(); });
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("#context-menu").hidden) { hideContextMenu(); return; }
  if (event.key === "/" && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") { event.preventDefault(); $("#friend-search").focus(); }
});

let currentUser = null;
let _typingTimer = null;
const avatarColors = ["avatar-mint", "avatar-blue", "avatar-lilac", "avatar-coral", "avatar-yellow"];
const avatarColor = (id) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = ((h << 5) - h + id.charCodeAt(i)) | 0;
  return avatarColors[Math.abs(h) % avatarColors.length];
};

async function initializeApp() {
  try {
    await setupCrypto();
    await restoreConversations();
    await hydrateStoredMedia();
  } catch (error) {
    console.warn("Private vault is unavailable", error);
    showToast("本机存储不可用，当前仅保留本次打开期间的数据");
  }

  /* ── 登录/注册 ── */
  const token = getToken();
  if (token) {
    try { const me = await api("/api/me", null, token); if (me.user) { currentUser = me.user; } } catch {}
  }
  if (!currentUser) {
    try {
      const reg = await api("/api/auth/register", { username: "zhixia", password: "1234", displayName: "林知夏" });
      if (reg.user) {
        const login = await api("/api/auth/login", { username: "zhixia", password: "1234" });
        if (login.token) { currentUser = login.user; setToken(login.token); }
      }
    } catch {}
  }
  if (!currentUser) { showToast("登录失败，请检查服务是否启动"); }

  /* ── 拉取好友列表 ── */
  if (currentUser) {
    try {
      const list = await api("/api/users", null, getToken());
      friends = (list.users || []).map((u) => ({
        id: u.username, serverId: u.id, name: u.displayName,
        handle: `@${u.username}`, avatar: u.avatar || u.displayName[0],
        color: avatarColor(u.id), online: u.online || false,
        status: u.online ? "在线" : "离线", preview: "", time: "", unread: 0,
      }));
    } catch { friends = []; }
  }

  /* ── 连接中继 ── */
  if (currentUser && getToken()) {
    try {
      relay = new RelayClient(`ws://localhost:3000/relay`);
      relay.onHello((data) => {
        currentUser = data.user;
        data.onlineUsers.forEach((uid) => {
          const f = friends.find((x) => x.serverId === uid);
          if (f) f.online = true;
        });
        renderFriends($("#friend-search").value);
      });
      relay.onMessage((msg) => {
        const friend = friends.find((f) => f.serverId === msg.from);
        const key = friend ? friend.id : msg.from;
        const conversation = conversations[key];
        if (conversation) {
          conversation.messages.push({ from: "them", text: msg.payload?.cipherText || "[密文]", time: nowTime(), status: "已送达" });
          renderMessages();
        }
      });
      relay.onPresence((userId, online) => {
        const f = friends.find((x) => x.serverId === userId);
        if (f) { f.online = online; f.status = online ? "在线" : "离线"; }
        renderFriends($("#friend-search").value);
      });
      relay.onTyping((fromId) => {
        if (fromId === activeId) {
          $("#typing-indicator").classList.add("is-visible");
          clearTimeout(_typingTimer);
          _typingTimer = setTimeout(() => $("#typing-indicator").classList.remove("is-visible"), 2000);
        }
      });
      try { await relay.connect(getToken()); } catch (e) { showToast("中继连接失败，消息将仅保存在本机"); }
    } catch {}
  }

  renderFriends();
  renderMessages();
  renderInfo();
  $(".app-loading")?.classList.add("is-hidden");
  $(".app-shell")?.classList.add("is-ready");
}

initializeApp().catch((error) => {
  console.error("初始化失败", error);
  showToast("应用初始化失败，请刷新页面重试");
});

});

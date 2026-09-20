/**
 * Web Push：让「应用不在前台」时也能收到来电提醒。
 *
 * ★ 为什么需要它
 *
 *   页面内的那套提醒（铃声 / 震动 / Notification）都有一个共同前提：
 *   **页面还活着**。而手机系统对后台页面毫不留情 —— 切走一会儿就冻结，
 *   再久一点直接杀掉。那一刻所有页面内手段全部失效，对方打过来这边毫无反应。
 *
 *   Web Push 由**推送服务**（FCM / APNs / Mozilla…）投递到系统，页面死活与它无关。
 *   这是唯一能覆盖「应用被冻结或已关闭」的方式。
 *
 * ★ 能力边界（必须说清，否则用户会以为装了就该万能）
 *
 *   · Android Chrome / Edge：完整支持
 *   · iOS：**必须**把本站「添加到主屏幕」后以 PWA 方式打开（iOS 16.4+），
 *          Safari 标签页里拿不到
 *   · 微信 / QQ 等内置浏览器：完全不支持
 *   · 需要 HTTPS —— 推送是 secure-context 能力
 *
 * ★ 为什么用 web-push 这个库
 *
 *   它做的是 RFC 8291（载荷加密）+ RFC 8292（VAPID 签名）。
 *   自己实现大约 150 行，而且**出错时是静默的** —— 推送就是不到，
 *   日志里也看不出所以然，排查成本极高。不值得为省一个依赖冒这个险。
 *   没装这个库时本模块整体降级为「不可用」，不影响其它任何功能。
 */

const store = require("./store");

let webpush = null;
try {
  webpush = require("web-push");
} catch {
  console.warn("[push] 未安装 web-push，Web Push 功能不可用（其它功能不受影响）");
}

/* VAPID 的 subject：推送服务用它在你乱发推送时联系你。
   RFC 要求是 mailto: 或 https: 开头的 URL。 */
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@habitat.local";

let cachedKeys = null;

/**
 * 取 VAPID 密钥；没有就生成一对并存下来。
 *
 * ⚠️ 必须**持久化**：换一次密钥，所有已订阅的浏览器全部失效，
 * 而且推送服务端只会静默拒收（返回 403），用户完全看不出原因 ——
 * 表现就是「突然收不到来电了」，没有任何报错可查。
 */
function getKeys() {
  if (cachedKeys) return cachedKeys;
  let pub = store.getSetting("vapid_public");
  let priv = store.getSetting("vapid_private");
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey;
    priv = k.privateKey;
    store.setSetting("vapid_public", pub);
    store.setSetting("vapid_private", priv);
    console.log("[push] 首次启动，已生成 VAPID 密钥对并保存");
  }
  cachedKeys = { publicKey: pub, privateKey: priv };
  return cachedKeys;
}

function isAvailable() {
  return !!webpush;
}

/** 下发给前端的 VAPID 公钥（订阅时要用它当 applicationServerKey） */
function getPublicKey() {
  if (!webpush) return "";
  return getKeys().publicKey;
}

/** 保存一条订阅。返回 false 表示这条订阅不可用（缺字段）。 */
function saveSubscription(userId, sub) {
  if (!sub || typeof sub.endpoint !== "string" || !sub.endpoint) return false;
  if (!sub.keys || !sub.keys.p256dh || !sub.keys.auth) return false;
  return store.savePushSub(userId, { endpoint: sub.endpoint, keys: sub.keys });
}

function removeSubscription(endpoint) {
  return store.deletePushSub(endpoint);
}

/**
 * 给某个用户的所有设备推一条。
 *
 * 永远不要 await 到阻塞业务 —— 调用方都是 fire-and-forget，
 * 推送慢或失败绝不该拖住消息投递或通话信令。
 */
async function sendToUser(userId, payload) {
  if (!webpush) return { ok: false, reason: "no-lib" };
  const subs = store.getPushSubs(userId);
  if (!subs.length) return { ok: false, reason: "no-subs" };

  const keys = getKeys();
  const body = JSON.stringify(payload);
  let sent = 0;
  let dropped = 0;

  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, {
          vapidDetails: { subject: VAPID_SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
          /* 来电提醒过期就没意义了 —— TTL 给 60 秒，别让它在离线队列里躺半天 */
          TTL: 60,
          /* urgency: high 让推送服务尽快投递，而不是攒着等省电窗口 */
          urgency: "high",
        });
        sent += 1;
      } catch (error) {
        const code = error?.statusCode;
        /* 404 / 410 = 这条订阅已经死了（用户清了浏览器数据、卸载了 PWA）。
           必须删掉 —— 否则每次来电都要往一个死地址推一遍，白等一轮超时。 */
        if (code === 404 || code === 410) {
          store.deletePushSub(s.endpoint);
          dropped += 1;
        } else {
          console.warn("[push] 发送失败", code || error?.message || error);
        }
      }
    })
  );

  return { ok: sent > 0, sent, dropped };
}

module.exports = { isAvailable, getPublicKey, saveSubscription, removeSubscription, sendToUser };

/* 启动时明确说一句「就绪」。
   ⚠️ 只在不缺依赖时打印 —— 缺依赖时上面已经有警告了。
   为什么要有这句：Web Push 的失败方式全是静默的（库没装 → 降级；
   密钥换了 → 推送服务拒收），部署完能一眼从日志确认「这项功能是开着的」，
   比事后从「为什么收不到通知」倒查省太多事。 */
if (webpush) {
  console.log("[push] Web Push 已就绪（VAPID 密钥在首次需要时自动生成并持久化）");
}

/**
 * Service Worker —— 只做一件事：把系统投递过来的 Web Push 变成一条通知。
 *
 * ★ 为什么必须有它
 *
 *   Web Push 的接收端**只能是** Service Worker。推送到达时页面可能
 *   根本没在运行（被系统杀了 / 用户关掉了），所以协议层面就要求有一个
 *   不依赖页面生命周期的接收者。没有 SW 就没有推送。
 *
 * ★ 为什么这里刻意保持极简
 *
 *   · **不缓存任何东西**。本站是加密聊天，缓存静态资源带来的唯一实际效果
 *     是「更新了却还在用旧版」—— 而这类问题极难排查（用户看到的和你发的
 *     不是同一份代码）。收益远小于代价。
 *   · **不处理 fetch 事件**。不拦截网络请求，行为与没有 SW 时完全一致。
 *     拦截请求会引入「离线时返回旧内容」这类很难解释的行为。
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    /* 载荷不是 JSON 就当作「没有正文」，照样弹一条 —— 有提醒总比没有强 */
  }

  const isCall = data.kind === "call";
  const title = data.title || (isCall ? "来电" : "新消息");
  const options = {
    body: data.body || "",
    /* 同一通来电只保留一条通知，不刷屏；tag 相同会自动替换 */
    tag: data.tag || (isCall ? "habitat-call" : "habitat-message"),
    /* 来电是要人做决定的，别让它自动消失 */
    requireInteraction: !!isCall,
    data: { url: data.url || "/" },
    /* tag 相同 + renotify 才会再次提醒（否则会被当成「同一条」静默替换） */
    renotify: !!isCall,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      /* 已经有打开的窗口 → 聚焦它，而不是再开一个新的。
         否则用户点一次通知就多一个标签页，很快就会攒一堆。 */
      for (const client of list) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(target);
    })
  );
});

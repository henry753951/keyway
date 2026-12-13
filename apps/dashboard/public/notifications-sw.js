/*
 * The dashboard's service worker: Web Push only. It has no fetch handler, so it never sits
 * between the browser and Keyway (sign-in, SSO and API requests are untouched).
 *
 * - push: shows the notification; its data keeps the deep link and, for action buttons,
 *   the one-time token.
 * - notificationclick on the body: focus an open dashboard window and send it to the link,
 *   or open a new one.
 * - notificationclick on a button: POST /api/v1/notifications/act { token, action } without
 *   cookies; on success a short result notification replaces it, otherwise the link opens so
 *   it can be handled by hand.
 * - `open` buttons open the link.
 */

const FALLBACK = "/";
const ICON = "/app/icon-192.png";

/** Only paths on this origin; anything else opens the app's start page. */
function safePath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//"))
    return FALLBACK;
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : FALLBACK;
  } catch {
    return FALLBACK;
  }
}

const text = (value, fallback, max) =>
  typeof value === "string" && value.trim() ? value.slice(0, max) : fallback;

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    payload = {};
  }
  const actions = Array.isArray(payload.actions)
    ? payload.actions
        .filter(
          (item) =>
            item &&
            typeof item.action === "string" &&
            /^[a-z_]{1,40}$/.test(item.action) &&
            typeof item.title === "string",
        )
        .slice(0, 2)
        .map((item) => ({
          action: item.action,
          title: item.title.slice(0, 40),
          kind: item.kind === "open" ? "open" : "keyway",
        }))
    : [];
  const token =
    typeof payload.token === "string" && actions.some((item) => item.kind === "keyway")
      ? payload.token
      : null;
  // 用其他裝置核准登入: open windows show the request at once; a closing push replaces the
  // request's notification (same tag; Safari requires every push to show one) and closes it.
  const signIn =
    (payload.kind === "sign_in_request" || payload.kind === "sign_in_closed") &&
    typeof payload.requestId === "string" &&
    /^[0-9a-f-]{36}$/.test(payload.requestId)
      ? { kind: payload.kind, id: payload.requestId }
      : null;
  if (signIn) {
    event.waitUntil(
      self.clients
        .matchAll({ type: "window" })
        .then((windows) =>
          windows.forEach((client) =>
            client.postMessage({
              type:
                signIn.kind === "sign_in_request"
                  ? "keyway:sign-in-request"
                  : "keyway:sign-in-closed",
              id: signIn.id,
            }),
          ),
        )
        .catch(() => undefined),
    );
  }
  if (signIn?.kind === "sign_in_closed") {
    const tag = `sign-in:${signIn.id}`;
    event.waitUntil(
      self.registration
        .showNotification(text(payload.title, "已在其他裝置處理", 120), {
          tag,
          icon: ICON,
          badge: ICON,
          lang: "zh-Hant",
          silent: true,
          data: { url: FALLBACK },
        })
        .then(() => self.registration.getNotifications({ tag }))
        .then((shown) => shown.forEach((notification) => notification.close()))
        .catch(() => undefined),
    );
    return;
  }
  // A button shows only when it can work: Keyway's need their token.
  const shown = actions.filter((item) => item.kind === "open" || Boolean(token));
  event.waitUntil(
    // Open dashboard windows refresh their unread badge.
    self.clients
      .matchAll({ type: "window" })
      .then((windows) =>
        windows.forEach((client) => client.postMessage({ type: "keyway:notified" })),
      )
      .catch(() => undefined),
  );
  event.waitUntil(
    self.registration.showNotification(text(payload.title, "Keyway", 120), {
      body: text(payload.body, "", 400),
      tag: signIn ? `sign-in:${signIn.id}` : text(payload.tag, undefined, 200),
      icon: ICON,
      badge: ICON,
      lang: "zh-Hant",
      actions: shown.map((item) => ({ action: item.action, title: item.title })),
      data: {
        url: signIn ? `/?sign-in-request=${signIn.id}` : safePath(payload.url),
        token,
        actions: token
          ? shown.filter((item) => item.kind === "keyway").map((item) => item.action)
          : [],
      },
    }),
  );
});

async function openPage(path) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
  if (open) {
    // The app moves there without a reload; a page that does not answer still gets focus.
    open.postMessage({ type: "keyway:navigate", url: path });
    await open.focus();
    return;
  }
  await self.clients.openWindow(path);
}

async function act(data, action, original) {
  let result = null;
  try {
    const response = await fetch("/api/v1/notifications/act", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token: data.token, action }),
    });
    result = await response.json().catch(() => null);
  } catch {
    result = null;
  }
  if (result && result.ok === true) {
    await self.registration.showNotification(text(result.title, "完成", 120), {
      body: original.title,
      tag: original.tag || undefined,
      icon: ICON,
      badge: ICON,
      lang: "zh-Hant",
      data: { url: safePath(result.url ?? data.url), token: null, actions: [] },
    });
    return;
  }
  await openPage(safePath(result?.url ?? data.url));
}

self.addEventListener("notificationclick", (event) => {
  const notification = event.notification;
  const data = notification.data ?? {};
  notification.close();
  if (
    event.action &&
    data.token &&
    Array.isArray(data.actions) &&
    data.actions.includes(event.action)
  )
    event.waitUntil(act(data, event.action, notification));
  else event.waitUntil(openPage(safePath(data.url)));
});

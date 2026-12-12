/**
 * Pages served by the identity endpoints (OIDC and SAML), on the shared card layout. They carry
 * no scripts (the logout page's nonce'd one aside) and no external assets.
 */
import { escapeHtml, htmlPage, messagePage, submitButton } from "../lib/html-page.ts";

/** The app a sign-in was for, when the page knows it: the way back into that app. */
export type ReturnApp = { name: string; url: string };

/** Only http(s) addresses become links; anything else leaves just Keyway link. */
export function returnApp(
  app: { name: string; url: string } | null | undefined,
): ReturnApp | undefined {
  if (!app) return undefined;
  try {
    const url = new URL(app.url);
    return url.protocol === "https:" || url.protocol === "http:"
      ? { name: app.name, url: url.href }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A sign-in that cannot continue. `title` and `message` are trusted markup: callers escape
 * any values they interpolate. With `app`, the first way out is back into that app (an
 * installed app shows this page in its own window, so 「回到 Keyway」 alone would lead into
 * a different app); Keyway stays as the quiet second link.
 */
export function statusPage(
  title: string,
  message: string,
  portalOrigin: string,
  app?: ReturnApp,
): string {
  const portal = { label: "回到 Keyway", href: `${portalOrigin}/` };
  return messagePage({
    title,
    message,
    actions: app
      ? [
          { label: `回到 ${app.name}`, href: app.url },
          { ...portal, secondary: true },
        ]
      : [portal],
  });
}

/** Asks the signed-in person to continue to an app (a POST, so no request is replayed by GET). */
export function continuePage(options: {
  appName: string;
  action: string;
  hiddenFields?: Record<string, string>;
  note?: string;
}): string {
  const name = escapeHtml(options.appName);
  const fields = Object.entries(options.hiddenFields ?? {})
    .map(
      ([key, value]) =>
        `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`,
    )
    .join("");
  return htmlPage(
    `繼續前往 ${name}`,
    `<h1>繼續前往 ${name}</h1><p>${options.note ?? "以 Keyway 帳號登入此應用。"}</p><form method="post" action="${escapeHtml(options.action)}">${fields}${submitButton(`繼續前往 ${options.appName}`)}</form>`,
  );
}

/**
 * Sign-out page for OIDC RP-initiated logout. `form` is oidc-provider's own confirmation form
 * (with its XSRF field); the page submits it right away, and the button covers browsers that
 * block the script. `logout=yes` ends every app's sign-in, not just the requesting one.
 */
export function logoutPage(form: string, nonce: string): string {
  const fields = `<input type="hidden" name="logout" value="yes">${submitButton("繼續登出")}</form>`;
  return htmlPage(
    "正在登出",
    `<h1>正在登出</h1><p>同時登出 Keyway 與所有應用。</p>${form.replace("</form>", fields)}<script nonce="${escapeHtml(nonce)}">document.getElementById("op.logoutForm").submit()</script>`,
  );
}

/** Shown after a logout that named no app to return to. */
export function loggedOutPage(portalOrigin: string): string {
  return messagePage({
    title: "已登出",
    message: "Keyway 與所有應用都已登出。",
    actions: [{ label: "重新登入", href: `${portalOrigin}/` }],
  });
}

export function consentPage(options: {
  appName: string;
  owner: string;
  shared: readonly string[];
  action: string;
  binding: string;
}): string {
  const name = escapeHtml(options.appName);
  const shared = options.shared.length
    ? `<ul class="shared">${options.shared.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
    : "";
  const action = escapeHtml(options.action);
  return htmlPage(
    `登入 ${name}`,
    `<h1>登入 ${name}</h1><p>${escapeHtml(options.owner)} 建立的應用。${shared ? "它會取得：" : "它只會知道是你登入。"}</p>${shared}<style>.shared{margin:12px 0 0;padding-left:20px;line-height:1.9}</style><form method="post" action="${action}"><input type="hidden" name="binding" value="${escapeHtml(options.binding)}"><input type="hidden" name="decision" value="allow">${submitButton("允許")}</form><form method="post" action="${action}" class="actions" style="margin-top:10px"><input type="hidden" name="binding" value="${escapeHtml(options.binding)}"><input type="hidden" name="decision" value="deny"><button class="secondary" type="submit" style="border:0;background:none;font:inherit;font-size:14px;cursor:pointer">取消</button></form><p class="note">之後可在「個人資料 › 授權的應用」撤銷。</p>`,
  );
}

/**
 * Pages of the keyway CLI sign-in: 核准 Keyway CLI？, the device code entry, and every result
 * page (hand-over to the terminal, approved, denied, expired, already used). No external assets;
 * one small nonce'd script tells an installed Keyway app (standalone window) from a browser tab,
 * so the app is never told to close itself and the terminal hand-over opens in a browser tab.
 * Without the script the pages still work: links stay plain links.
 */
import { randomBytes } from "node:crypto";
import { brandMark } from "../../lib/brand-mark.ts";
import { escapeHtml } from "../../lib/html-page.ts";

/** A fresh value for the page's `script-src 'nonce-…'`. */
export function pageNonce(): string {
  return randomBytes(16).toString("base64");
}

/** The CSP of every CLI page: inline styles, the one nonce'd script, forms to this origin. */
export function cliPageCsp(nonce: string): string {
  return `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
}

const styles = `*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;background:#f6f5f0}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:48px 20px;background:#f6f5f0;color:#191c18;font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang TC","Noto Sans TC",system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden}
.wash{position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
.wash i{position:absolute;width:75vmax;height:75vmax;border-radius:50%;background:radial-gradient(closest-side,var(--c),transparent)}
.wash i:first-child{--c:rgb(75 122 92/.16);top:-30vmax;left:-20vmax;animation:drift-a 34s ease-in-out infinite alternate}
.wash i:last-child{--c:rgb(205 240 79/.2);right:-25vmax;bottom:-35vmax;animation:drift-b 40s ease-in-out infinite alternate}
@keyframes drift-a{to{transform:translate3d(14vmax,10vmax,0) scale(1.08)}}
@keyframes drift-b{to{transform:translate3d(-16vmax,-8vmax,0) scale(.94)}}
main{width:100%;max-width:400px;text-align:center}
.brand{display:inline-flex;align-items:center;gap:8px;margin-bottom:44px;font-size:13px;font-weight:600;letter-spacing:.08em}
.brand svg{display:block;width:24px;height:24px}
.brand span{color:#676c63;font-weight:400;letter-spacing:0}
.glyph{display:block;width:60px;height:60px;margin:0 auto 22px;animation:pop .45s cubic-bezier(.2,.8,.2,1) both}
.glyph circle{fill:#213c2e}
.glyph path{fill:none;stroke:#f6f5f0;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:24;stroke-dashoffset:24;animation:draw .5s .3s cubic-bezier(.65,0,.35,1) forwards}
.glyph.quiet circle{fill:none;stroke:#213c2e;stroke-width:1.2}
.glyph.quiet path{stroke:#213c2e}
@keyframes pop{from{opacity:0;transform:scale(.86)}}
@keyframes draw{to{stroke-dashoffset:0}}
h1{margin:0;font-size:24px;line-height:1.4;font-weight:650;letter-spacing:-.01em}
h2.sub{margin:34px 0 0;font-size:17px;font-weight:650}
h1 mark{padding:0 .14em;color:inherit;background:linear-gradient(#cdf04f,#cdf04f) 0 86%/100% .42em no-repeat;animation:marker .6s .5s cubic-bezier(.65,0,.35,1) both}
@keyframes marker{from{background-size:0 .42em}}
p{margin:10px 0 0;color:#676c63}
.device{color:#191c18;font-weight:600;overflow-wrap:anywhere}
.code{margin:20px 0 0;color:#191c18;font:600 34px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 18px;max-width:320px;margin:26px auto 0;font-size:14px;text-align:left}
dt{color:#676c63}
dd{margin:0;overflow-wrap:anywhere}
.note{font-size:14px}
.actions{display:grid;gap:8px;margin-top:30px}
form{margin:0}
.btn{display:inline-flex;width:100%;min-height:48px;align-items:center;justify-content:center;gap:8px;border:0;border-radius:999px;background:#213c2e;color:#f6f5f0;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.btn:hover{background:#2c4d3b}
.btn.ghost{background:transparent;color:#191c18}
.btn.ghost:hover{background:rgb(33 60 46/.07)}
.hint{margin-top:22px;font-size:13px}
.link{color:#213c2e;text-decoration:underline;text-decoration-color:rgb(33 60 46/.35);text-underline-offset:4px}
label{display:block;margin:26px 0 8px;font-size:14px;font-weight:600}
input.entry{width:100%;min-height:56px;border:0;border-radius:16px;padding:0 16px;background:rgb(33 60 46/.06);color:#191c18;font:600 24px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em;text-align:center;text-transform:uppercase}
code{color:#191c18;font:.92em ui-monospace,SFMono-Regular,Menlo,monospace}
.error{color:#9b2c1f;font-size:14px}
.picks{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:14px}
.pick{width:100%;min-height:64px;border:0;border-radius:18px;background:rgb(33 60 46/.07);color:#191c18;font:600 28px/1 ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer}
.pick:hover{background:rgb(33 60 46/.13)}
[hidden]{display:none!important}
:focus-visible{outline:2px solid #4b7a5c;outline-offset:-2px}
.btn:not(.ghost):focus-visible{outline-color:#f6f5f0;outline-offset:-4px}
.link:focus-visible{outline:none;text-decoration-color:currentColor;text-decoration-thickness:2px}
input.entry:focus,input.entry:focus-visible{outline:none;box-shadow:inset 0 0 0 1px #4b7a5c}
@media (prefers-reduced-motion:reduce){*,::before,::after{animation:none!important}.glyph path{stroke-dashoffset:0}}`;

/**
 * Marks the page as running in an installed app (`app`) or a browser tab (`tab`): elements
 * with `data-show="app"`/`"tab"` appear only there, `"noapp"` everywhere except the app. The
 * `data-continue` link is followed after a short beat in a tab; in the app it opens in a new
 * browser tab on click instead, so the app window never navigates to the terminal.
 */
const modeScript = `(()=>{const app=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;const mode=app?"app":"tab";document.documentElement.dataset.mode=mode;for(const el of document.querySelectorAll("[data-show]"))el.hidden=el.dataset.show==="noapp"?app:el.dataset.show!==mode;const go=document.querySelector("[data-continue]");if(!go)return;if(app){go.target="_blank";go.rel="noopener"}else setTimeout(()=>location.replace(go.href),600)})()`;

type Glyph = "check" | "cross" | "clock" | "dash";
const glyphPaths: Record<Glyph, string> = {
  check: "M7.5 12.4l3 3 6-6.3",
  cross: "M9 9l6 6M15 9l-6 6",
  clock: "M12 7.5V12l3 2",
  dash: "M8.5 12h7",
};
const glyph = (kind: Glyph) =>
  `<svg class="glyph${kind === "check" ? "" : " quiet"}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11.4"/><path d="${glyphPaths[kind]}"/></svg>`;

/** The shell; `body` is trusted markup (callers escape values). */
function shell(title: string, body: string, nonce: string): string {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><meta name="theme-color" content="#f6f5f0"><title>${escapeHtml(title)} · Keyway CLI</title><style>${styles}</style></head><body><div class="wash" aria-hidden="true"><i></i><i></i></div><main><div class="brand"><span aria-hidden="true">${brandMark}</span>Keyway<span>CLI</span></div>${body}</main><script nonce="${escapeHtml(nonce)}">${modeScript}</script></body></html>`;
}

/** Where 回到單一入口 leads: the CLI 裝置 page when the sign-in started there, else 應用列表. */
export type ReturnTo = "devices" | "apps";
const returnPath = (portalOrigin: string, to: ReturnTo) =>
  `${portalOrigin}${to === "devices" ? "/security/sessions" : "/"}`;

/**
 * The closing lines of a result page: in a browser tab 「可以關閉這個分頁」 plus a quiet link;
 * in the installed app a primary 回到單一入口 button instead (there is no tab to close);
 * without the script only the link.
 */
function closing(portalOrigin: string, to: ReturnTo, tabLine: string) {
  const href = escapeHtml(returnPath(portalOrigin, to));
  return `<div class="actions" data-show="app" hidden><a class="btn" href="${href}">回到單一入口</a></div><p class="hint"><span data-show="tab" hidden>${tabLine}<br></span><a class="link" data-show="noapp" href="${href}">回到單一入口</a></p>`;
}

const field = (name: string, value: string) =>
  `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;

/** 連線裝置: enter (or confirm the prefilled) code shown by the CLI. */
export function deviceInputPage(options: {
  action: string;
  xsrf: string;
  nonce: string;
  userCode?: string | undefined;
  error?: string | undefined;
}): string {
  const value = options.userCode ? ` value="${escapeHtml(options.userCode)}"` : "";
  const error = options.error
    ? `<p class="error" role="alert">${escapeHtml(options.error)}</p>`
    : "";
  return shell(
    "連線裝置",
    `<h1>連線裝置</h1><p>輸入終端機顯示的代碼。</p><form method="post" action="${escapeHtml(options.action)}">${field("xsrf", options.xsrf)}<label for="user_code">裝置代碼</label><input class="entry" id="user_code" name="user_code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="16" placeholder="XXXX-XXXX" required${value}>${error}<div class="actions"><button class="btn" type="submit">繼續</button></div></form>`,
    options.nonce,
  );
}

/**
 * 核准 Keyway CLI？ with the request's device name, address and time, for both the browser
 * (loopback) and the device flow; the device flow also shows its code large, to compare with
 * the terminal. Each button posts its own fields to `action`.
 */
export function cliConfirmPage(options: {
  action: string;
  approve: Record<string, string>;
  deny: Record<string, string>;
  deviceName: string | null;
  ipAddress: string | null;
  requestedAt: Date | null;
  username: string;
  nonce: string;
  userCode?: string | undefined;
  /** Requested with `max_age=0`: the approval also counts as a fresh verification. */
  stepUp?: boolean | undefined;
  /**
   * Number matching (the request named an account): three numbers, one of them shown in the
   * terminal. Each posts the approve fields with `match`; only the right one approves.
   */
  matchChoices?: readonly number[] | undefined;
}): string {
  const fields = (values: Record<string, string>) =>
    Object.entries(values)
      .map(([name, value]) => field(name, value))
      .join("");
  const time = options.requestedAt
    ? options.requestedAt.toLocaleString("zh-TW", {
        timeZone: "UTC",
        timeZoneName: "short",
        hour12: false,
      })
    : "未記錄";
  const code = options.userCode
    ? `<p class="code" aria-label="代碼">${escapeHtml(options.userCode)}</p><p class="note">確認和終端機顯示的代碼相同。</p>`
    : "";
  const action = escapeHtml(options.action);
  const picks = options.matchChoices?.length
    ? `<h2 class="sub">選擇終端機顯示的數字</h2><p class="note">選錯會拒絕這次登入。</p><div class="picks">${options.matchChoices
        .map(
          (choice) =>
            `<form method="post" action="${action}">${fields({ ...options.approve, match: String(choice) })}<button class="pick" type="submit" aria-label="核准，數字 ${choice}">${choice}</button></form>`,
        )
        .join("")}</div>`
    : "";
  const approveForm = picks
    ? ""
    : `<form method="post" action="${action}">${fields(options.approve)}<button class="btn" type="submit">核准</button></form>`;
  return shell(
    "核准 Keyway CLI？",
    `<h1>核准 Keyway CLI？</h1>${code}<dl><dt>裝置名稱</dt><dd>${escapeHtml(options.deviceName ?? "未提供")}</dd><dt>要求來源</dt><dd>${escapeHtml(options.ipAddress ?? "未記錄")}</dd><dt>要求時間</dt><dd>${escapeHtml(time)}</dd><dt>登入帳號</dt><dd>${escapeHtml(options.username)}</dd></dl>${options.stepUp ? '<p class="note">這次登入需要重新驗證身分。</p>' : ""}<p class="note">核准後，這台裝置可透過 CLI 使用你的帳號。只在你自己啟動登入時核准。</p>${picks}<div class="actions">${approveForm}<form method="post" action="${action}">${fields(options.deny)}<button class="btn ghost" type="submit">拒絕</button></form></div>`,
    options.nonce,
  );
}

export type DeviceResult = "success" | "denied" | "expired" | "used" | "failed" | "limited";

/** A finished or failed device sign-in; nothing to submit. */
export function deviceResultPage(options: {
  kind: DeviceResult;
  portalOrigin: string;
  returnTo: ReturnTo;
  nonce: string;
  deviceName?: string | null | undefined;
}): string {
  const again = "請在終端機重新執行 <code>keyway auth login --device</code>。";
  const [title, glyphKind, message]: readonly [string, Glyph, string] = (
    {
      success: [
        "已核准",
        "check",
        options.deviceName
          ? `<span class="device">${escapeHtml(options.deviceName)}</span> 已登入 Keyway CLI。`
          : "Keyway CLI 已登入。",
      ],
      denied: ["已拒絕", "cross", "這台裝置不會取得存取權。"],
      expired: ["代碼已過期", "clock", again],
      used: ["這個代碼已用過", "dash", again],
      failed: ["無法完成連線", "dash", again],
      limited: ["嘗試次數過多", "clock", "請稍候一分鐘再輸入代碼。"],
    } as const
  )[options.kind];
  const heading = options.kind === "success" ? `<mark>${title}</mark>` : title;
  const tabLine = options.kind === "limited" ? "" : "可以關閉這個分頁，回到終端機。";
  return shell(
    title,
    `${glyph(glyphKind)}<h1>${heading}</h1><p>${message}</p>${closing(options.portalOrigin, options.returnTo, tabLine)}`,
    options.nonce,
  );
}

export type HandOver = "approved" | "denied" | "failed";

/**
 * After 核准／拒絕 in the browser (loopback) flow: the result, then the hand-over to the CLI's
 * local callback. A browser tab continues there after a short beat; the installed app shows
 * 回到終端機, which opens it in a browser tab. A closed terminal is not an error.
 */
export function handOverPage(options: {
  kind: HandOver;
  callback: string;
  portalOrigin: string;
  nonce: string;
  deviceName?: string | null | undefined;
}): string {
  const [title, glyphKind, message]: readonly [string, Glyph, string] = (
    {
      approved: [
        "已核准",
        "check",
        options.deviceName
          ? `<span class="device">${escapeHtml(options.deviceName)}</span> 正在登入 Keyway CLI。`
          : "Keyway CLI 正在登入。",
      ],
      denied: ["已拒絕", "cross", "這台裝置不會取得存取權。"],
      failed: ["無法完成登入", "dash", "請在終端機重新執行 <code>keyway auth login</code>。"],
    } as const
  )[options.kind];
  const heading = options.kind === "approved" ? `<mark>${title}</mark>` : title;
  const home = escapeHtml(returnPath(options.portalOrigin, "apps"));
  return shell(
    title,
    `${glyph(glyphKind)}<h1>${heading}</h1><p>${message}</p><div class="actions"><a class="btn" data-continue href="${escapeHtml(options.callback)}">回到終端機</a><a class="btn ghost" data-show="app" hidden href="${home}">回到單一入口</a></div><p class="hint"><span data-show="noapp">終端機已關閉的話，可以直接關閉這個頁面。<br><a class="link" href="${home}">回到單一入口</a></span><span data-show="app" hidden>終端機已關閉的話，回到單一入口即可。</span></p>`,
    options.nonce,
  );
}

/** A loopback sign-in link opened again after it was approved or denied. */
export function usedLinkPage(options: { portalOrigin: string; nonce: string }): string {
  return shell(
    "這個登入連結已用過",
    `${glyph("dash")}<h1>這個登入連結已用過</h1><p>請在終端機重新執行 <code>keyway auth login</code>。</p>${closing(options.portalOrigin, "apps", "可以關閉這個分頁。")}`,
    options.nonce,
  );
}

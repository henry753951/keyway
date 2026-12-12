import type { ServerResponse } from "node:http";
import { escapeHtml } from "../lib/html-page.ts";
import type { InteractionRefusal } from "./oidc-interaction.ts";
import { statusPage } from "./pages.ts";

export function sendPage(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
  });
  res.end(html);
}

/** The status and page for a refusal that shows one. */
function refusalPage(
  refusal: Exclude<InteractionRefusal, { kind: "login_needed" }>,
  portal: string,
): [number, string] {
  switch (refusal.kind) {
    case "method_not_allowed":
      return [405, statusPage("無法完成登入", "不支援的請求方式。", portal)];
    case "invalid_request":
      return [400, statusPage("無法完成登入", "登入要求無效，請返回原應用重新開始。", portal)];
    case "app_paused":
      return [
        403,
        statusPage("應用暫停使用", "這個應用目前未開放單一登入，請聯絡管理員。", portal),
      ];
    // A missing NAS account reads like any other missing permission.
    case "not_permitted":
    case "nas_account_needed":
      return [
        403,
        statusPage(
          "無法前往此應用",
          `你的帳號沒有 ${escapeHtml(refusal.appName)} 的使用權限。請聯絡管理員，或回到 Keyway 選擇其他應用。`,
          portal,
        ),
      ];
    case "cross_site":
      return [403, statusPage("無法完成登入", "請返回原應用重新開始登入。", portal, refusal.back)];
    case "session_changed":
      return [
        400,
        statusPage("無法完成登入", "登入狀態已變更，請返回原應用重新登入。", portal, refusal.back),
      ];
    case "invalid_grant":
      return [
        400,
        statusPage("無法完成登入", "授權資料無效，請返回原應用重新登入。", portal, refusal.back),
      ];
    case "unsupported_prompt":
      return [
        400,
        statusPage(
          "無法完成登入",
          "不支援的登入步驟，請返回原應用重新開始。",
          portal,
          refusal.back,
        ),
      ];
    case "expired":
      return [
        400,
        statusPage(
          "登入連結已失效",
          "這個登入步驟已完成或已過期（例如重新整理、返回上一頁或停留太久）。請回到原本的應用重新登入；若已登入，直接重新開啟應用即可。",
          portal,
        ),
      ];
  }
}

/**
 * Answers a refused interaction: to the Keyway sign-in page (which returns to `returnTo`), or a
 * page saying why the sign-in cannot go on.
 */
export function respondToRefusal(
  res: ServerResponse,
  refusal: InteractionRefusal,
  context: { publicOrigin: string; returnTo: string },
): void {
  if (refusal.kind === "login_needed") {
    res.writeHead(303, {
      location: `${context.publicOrigin}/login?returnTo=${encodeURIComponent(context.returnTo)}`,
      "cache-control": "no-store",
    });
    res.end();
    return;
  }
  const [status, html] = refusalPage(refusal, context.publicOrigin);
  sendPage(res, status, html);
}

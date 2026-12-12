import { messagePage } from "../../lib/html-page.ts";

/** Served for a route that is switched off, in place of the app. */
export const MAINTENANCE_PAGE = messagePage({
  title: "服務暫停中",
  heading: "這個服務目前暫停中",
  message: "管理員暫時停用了這個入口，請稍後再試或聯絡管理員。",
});

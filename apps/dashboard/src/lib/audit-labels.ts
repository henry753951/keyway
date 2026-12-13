/**
 * zh-Hant words for Keyway's audit events (稽核紀錄 and every 活動 tab), so people never read
 * raw keys like `auth.passkey` or `app_route.update`. Shared: any page that lists audit or
 * event rows uses these. Keys come from the API's `auditEvent.create` calls; one this map does
 * not know falls back to its area plus a generic verb (「自架服務 · 其他操作」), never the key.
 */

/** Exact keys. */
const actions: Record<string, string> = {
  "auth.device_approval.request": "請求裝置核准",
  "auth.device_approval.sign_in": "以其他裝置核准登入",
  "account.device_approval": "變更裝置核准登入設定",
  "session.sign_in_requests": "變更登入請求接收設定",
  "cli.authorize": "核准 CLI 登入",
  "cli.session_revoked": "撤銷 CLI 登入",
  "automation.create": "建立自動化帳號",
  "automation.key_replace": "更換自動化金鑰",
  "automation.revoke": "停用自動化帳號",
  "automation.sign_in": "自動化帳號登入",
  // 登入
  "auth.email": "以 Email 驗證碼登入",
  "auth.email.send": "寄出驗證碼",
  "auth.passkey": "以 Passkey 登入",
  "auth.mfa": "通過兩步驟驗證",
  "auth.reauth": "再次確認身分",
  "auth.saml": "以 SAML 登入應用",
  "auth.github": "以 GitHub 登入",
  "auth.discord": "以 Discord 登入",
  "auth.login": "登入",
  "auth.logout": "登出",
  // 登入方式與裝置
  "passkey.register": "新增 Passkey",
  "passkey.rename": "重新命名 Passkey",
  "passkey.revoke": "移除 Passkey",
  "identity.link": "連結外部帳號",
  "identity.unlink": "解除連結外部帳號",
  "mfa.totp.enable": "啟用驗證器",
  "mfa.totp.disable": "停用驗證器",
  "mfa.recovery_codes.regenerate": "重新產生復原碼",
  "mfa.recovery.complete": "完成驗證方式重設",
  "admin.mfa.reset": "管理員重設驗證器",
  "session.revoke": "登出一個裝置",
  "session.revoke_all": "登出所有裝置",
  // 帳號
  "user.create": "建立帳號",
  "role.create": "新增角色",
  "role.update": "重新命名角色",
  "role.member_add": "加入角色",
  "role.member_remove": "移出角色",
  "role.delete": "刪除角色",
  "user.update": "變更帳號",
  "user.invite_link": "邀請連結",
  "user.invite_email": "寄出邀請信",
  "user.invite_accept": "以邀請連結啟用帳號",
  "user.username.change": "變更使用者名稱",
  "user.email.change_request": "申請變更 Email",
  "user.email.send": "寄送新信箱驗證碼",
  "user.email.change": "變更 Email",
  "user.email.notice": "通知原 Email",
  // 權杖
  "access_token.create": "建立路由存取權杖",
  "access_token.revoke": "撤銷路由存取權杖",
  "access_token.revoke_previous": "提前停用舊路由權杖",
  "api_token.revoke_previous": "提前停用舊 API 權杖",
  "access_token.rotate": "輪替路由存取權杖",
  "access_token.limit": "變更路由存取權杖限流",
  "sign_in.block": "封鎖登入嘗試",
  "sign_in.unblock": "解除登入封鎖",
  "sign_in.trust_network": "新增信任網段",
  "sign_in.untrust_network": "移除信任網段",
  "api_token.create": "建立 API 權杖",
  "api_token.revoke": "撤銷 API 權杖",
  "api_token.rotate": "換新 API 權杖",
  "api_token.request": "以 API 權杖變更資料",
  // 應用
  "application.create": "建立應用",
  "application.update": "變更應用",
  "application.delete": "刪除應用",
  "application.enable": "啟用應用",
  "application.disable": "停用應用",
  "application.link.icon.update": "更新連結圖示",
  "application.link.icon.remove": "移除連結圖示",
  "application.icon.update": "更新應用圖示",
  "application.icon.remove": "移除應用圖示",
  "application.link.create": "新增應用連結",
  "application.link.update": "變更應用連結",
  "application.link.delete": "刪除應用連結",
  "application.link.reorder": "調整應用連結順序",
  "application.sso.request": "要求設定單一登入",
  "application.sso.save": "儲存單一登入設定",
  "application.sso.secret": "查看單一登入密鑰",
  "application.sso.secret.view": "查看單一登入密鑰",
  "application.sso.rotate": "更換單一登入密鑰",
  "application.sso.revoke": "撤銷單一登入",
  // 自架服務
  "user.delete": "刪除成員",
  "user.delete.reviewed": "檢視刪帳後保留的外部帳號",
  "user.delete.nas_disable_requested": "要求停用 NAS 帳號",
  "personal_prefix.release": "釋出保留的個人網址",
  "personal_prefix.change": "更改個人網址",
  "app_route.create": "建立自架服務",
  "app_route.update": "變更自架服務",
  "app_route.delete": "刪除自架服務",
  "app_route.lease_expired": "移除租約到期的自架服務",
  "app_route.revert": "還原自架服務",
  "app_route.sessions_revoke": "登出自架服務的所有人",
  "app_route.probe": "檢測自架服務",
  "app_route.network.add": "新增上游網路",
  "app_route.network.remove": "移除上游網路",
  "app_route.sso.link": "路由連結單一登入",
  "app_route.sso.unlink": "路由解除單一登入",
  "proxy_route_draft.create": "建立路由草稿",
  "proxy_route_draft.update": "變更路由草稿",
  "gateway.restore_renumber": "閘道設定重新編號",
  // 信箱
  "operator.admin.create": "由主機建立管理員",
  "operator.account.import": "匯入待啟用帳號",
  "app.consent.grant": "授權應用",
  "app.consent.revoke": "撤銷應用授權",
  "bootstrap.admin": "初始化第一位管理員",
  // NAS
  "nas.link": "綁定既有 NAS 帳號",
  "nas.sync": "同步 NAS 帳號",
  "nas.connection.save": "連接 NAS",
  "nas.connection.disconnect": "中斷 NAS 連線",
  "nas.connection.sync": "變更 NAS 自動同步",
  "nas.connection.probe": "讀取 NAS 憑證",
  "nas.connection.test": "測試 NAS 連線",
  "nas.password": "設定 NAS 密碼",
  "nas.password.reveal": "查看 NAS 密碼",
  "nas.password.vault": "保存 NAS 密碼",
  // 同步
  "inventory.refresh": "要求更新同步資料",
  "github.member.add": "邀請加入 GitHub 組織",
  "github.member.remove": "移出 GitHub 組織",
  "github.team.add": "加入 GitHub 團隊",
  "github.team.remove": "移出 GitHub 團隊",
  // 公告
  "announcement.create": "發佈公告",
  "announcement.update": "編輯公告",
  "announcement.delete": "刪除公告",
  // 其他
  "dashboard.slow_request": "主控台請求緩慢",
  "dashboard.route_error": "主控台頁面錯誤",
};

/** Areas, by the key's first part (and a few two-part areas), for unknown keys and filters. */
const areas: Record<string, string> = {
  auth: "登入",
  passkey: "Passkey",
  identity: "外部帳號",
  mfa: "兩步驟驗證",
  admin: "管理",
  session: "登入裝置",
  role: "角色",
  user: "帳號",
  access_token: "路由存取權杖",
  api_token: "API 權杖",
  sign_in: "登入防護",
  application: "應用",
  app_route: "自架服務",
  proxy_route_draft: "自架服務",
  gateway: "閘道",
  operator: "系統設定",
  bootstrap: "系統設定",
  nas: "NAS",
  inventory: "同步",
  github: "GitHub",
  dashboard: "主控台",
  notification: "通知",
  announcement: "公告",
};

/** Last words of a key, for unknown keys within a known area. */
const verbs: Record<string, string> = {
  create: "建立",
  add: "新增",
  update: "變更",
  change: "變更",
  delete: "刪除",
  remove: "移除",
  revoke: "撤銷",
  enable: "啟用",
  disable: "停用",
  rename: "重新命名",
  send: "寄出",
  sync: "同步",
  refresh: "更新",
  view: "查看",
  reveal: "查看",
};

const areaOf = (key: string) => key.split(".")[0] ?? key;

/** Whether a key has its own words (not the area fallback). */
export const isKnownAuditAction = (key: string) => key in actions;

/** What happened, in words: the exact label, else the area and a verb, else 其他操作. */
export function auditActionLabel(key: string): string {
  const exact = actions[key];
  if (exact) return exact;
  const area = areas[areaOf(key)];
  const last = key.split(/[._]/).at(-1) ?? "";
  const verb = verbs[last];
  if (area) return `${area} · ${verb ?? "其他操作"}`;
  return verb ? `${verb}（其他項目）` : "其他操作";
}

/** The area a key belongs to (「自架服務」), for grouping and the action filter. */
export function auditAreaLabel(key: string): string {
  return areas[areaOf(key)] ?? "其他";
}

/** Targets, by the API's `targetType`. */
const targets: Record<string, string> = {
  role: "角色",
  user: "帳號",
  session: "登入裝置",
  passkey: "Passkey",
  identity: "外部帳號",
  "github-identity": "GitHub 帳號",
  access_token: "路由存取權杖",
  api_token: "API 權杖",
  application: "應用",
  app_route: "自架服務",
  announcement: "公告",
  proxy_route_draft: "路由草稿",
  upstream_network: "上游網路",
  ip: "位址",
  account: "登入帳號",
  trusted_network: "信任網段",
  gateway_config: "閘道設定",
  gateway_probe: "閘道檢測",
  nas: "NAS",
  "inventory-source": "同步來源",
  "dashboard-route": "主控台頁面",
};

export function auditTargetLabel(type: string): string {
  return targets[type] ?? "其他項目";
}

export type AuditTone = "good" | "bad" | "warn" | "neutral";
/** Outcomes; the API writes a few fixed words. */
const outcomes: Record<string, [string, AuditTone]> = {
  success: ["成功", "good"],
  accepted: ["已接受", "good"],
  failure: ["失敗", "bad"],
  failed: ["失敗", "bad"],
  denied: ["已拒絕", "bad"],
  limited: ["已限流", "warn"],
  unknown: ["結果不明", "warn"],
  attempt: ["嘗試", "neutral"],
  requested: ["已要求", "neutral"],
  pending: ["處理中", "neutral"],
  queued: ["已排入", "neutral"],
  reported: ["已回報", "neutral"],
  removed: ["已移除", "neutral"],
  issued: ["已產生", "good"],
  revoked: ["已撤銷", "neutral"],
  not_found: ["找不到對象", "warn"],
  sso_not_manageable: ["無法管理單一登入", "warn"],
};

export function auditOutcome(outcome: string): { label: string; tone: AuditTone } {
  const known = outcomes[outcome];
  return known ? { label: known[0], tone: known[1] } : { label: "其他結果", tone: "neutral" };
}

/** The action filter's choices: an area's prefix (the API matches `auth` to `auth.*`). */
export const auditActionGroups: { value: string; label: string }[] = [
  { value: "auth", label: "登入" },
  { value: "user", label: "帳號" },
  { value: "passkey", label: "Passkey" },
  { value: "mfa", label: "兩步驟驗證" },
  { value: "session", label: "登入裝置" },
  { value: "access_token", label: "路由存取權杖" },
  { value: "api_token", label: "API 權杖" },
  { value: "sign_in", label: "登入防護" },
  { value: "application", label: "應用" },
  { value: "app_route", label: "自架服務" },
  { value: "nas", label: "NAS" },
  { value: "github", label: "GitHub" },
];

/** The resource-type filter's choices. */
export const auditTargetTypes: { value: string; label: string }[] = [
  "user",
  "session",
  "passkey",
  "access_token",
  "api_token",
  "application",
  "app_route",
  "nas",
].map((value) => ({ value, label: targets[value]! }));

import { Globe, Lock, ShieldCheck, type LucideIcon } from "lucide-react";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errors";
export type { Role } from "@/components/settings-page";
import type { Role } from "@/components/settings-page";
import { routeErrors, type AccessPolicy, type AppRoute, type RouteAccess } from "../client";

export const accessMeta: Record<RouteAccess, { label: string; hint: string; icon: LucideIcon }> = {
  PUBLIC: { label: "免登入", hint: "任何人都能開啟", icon: Globe },
  SSO: { label: "需要登入", hint: "任何帳號", icon: Lock },
  SSO_ROLES: { label: "限角色", hint: "只限指定的角色", icon: ShieldCheck },
};

/** The route's target in one line: its address. */
export const upstreamText = (route: { upstream: AppRoute["upstream"] }) => {
  if (!route.upstream) return "未設定";
  const { scheme, host, port, insecure } = route.upstream;
  return `${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}${insecure ? "（接受自簽）" : ""}`;
};

/** Who may sign in, in a few words: 「成員」「指定角色」, or 「沒有人」. */
export function audienceText(policy: AccessPolicy): string {
  if (!policy.members.enabled) return policy.externals.enabled ? "外部人員" : "沒有人";
  return (
    (policy.members.rolesOnly ? "指定角色" : "成員") +
    (policy.externals.enabled ? "、外部人員" : "")
  );
}

/** A route's policy in one line, e.g. 「需要登入 · 成員」. */
export function policyText(policy: AccessPolicy): string {
  if (policy.mode === "PUBLIC")
    return policy.members.enabled || policy.externals.enabled ? "免登入 · 可選擇登入" : "免登入";
  if (policy.members.enabled && policy.members.rolesOnly)
    return policy.externals.enabled ? "限角色＋外部人員" : "限角色";
  return `需要登入 · ${audienceText(policy)}`;
}

export function accessText(route: { access: RouteAccess; accessRoles: string[] }, roles: Role[]) {
  if (route.access !== "SSO_ROLES") return accessMeta[route.access].label;
  return `${accessMeta.SSO_ROLES.label}：${roleNames(route.accessRoles, roles)}`;
}

export const roleNames = (keys: string[], roles: Role[]) =>
  keys.length
    ? keys.map((key) => roles.find((role) => role.key === key)?.label ?? key).join("、")
    : "未選擇";

const conflictFieldLabel: Record<string, string> = {
  name: "名稱",
  hostnameLabel: "網址",
  ingress: "入口方式",
  upstream: "目的服務",
  enabled: "狀態",
  access: "誰可以開啟",
  accessRoles: "角色",
  sourceAllowlist: "來源 IP 限制",
  listed: "應用顯示",
  directoryRoles: "應用可見範圍",
  category: "類別",
  rules: "路徑規則",
  tokenHeader: "權杖標頭",
  customHost: "網址",
};

/** 「王小明剛修改了「目的服務」…」 when the server says who; the plain message otherwise. */
function conflictMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const { by, conflictingFields } = body as { by?: unknown; conflictingFields?: unknown };
  const name =
    typeof by === "object" && by !== null && typeof (by as { name?: unknown }).name === "string"
      ? (by as { name: string }).name
      : null;
  const fields = Array.isArray(conflictingFields)
    ? conflictingFields.flatMap((field) =>
        typeof field === "string" && conflictFieldLabel[field] ? [conflictFieldLabel[field]] : [],
      )
    : [];
  if (!name && !fields.length) return null;
  return `${name ?? "其他人"}剛修改了${fields.length ? `「${fields.join("、")}」` : "這個自架服務"}，請重新整理後再編輯。`;
}

export function routeErrorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code === "route_revision_conflict")
    return conflictMessage(failure.body) ?? routeErrors.route_revision_conflict!;
  if (failure instanceof ApiError && failure.code && routeErrors[failure.code])
    return routeErrors[failure.code]!;
  return errorMessage(failure, fallback);
}

export const accessOptions = (Object.keys(accessMeta) as RouteAccess[]).map((value) => ({
  value,
  ...accessMeta[value],
}));

export const ingressLabel = { INTERNAL: "內網／VPN", WAN: "公開網路" } as const;

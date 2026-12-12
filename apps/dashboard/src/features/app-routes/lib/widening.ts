import type { AccessPolicy, AppRouteInput, RuleMode } from "../client";

/**
 * Changes that let more people (or more of the internet) reach a route. They take effect when
 * saved and 復原 only comes afterwards, so they are confirmed first; narrowing changes save
 * without asking. Pure (unit-tested).
 */

export type WideningReason =
  | "public"
  | "wan"
  | "roles_removed"
  | "members_added"
  | "externals_added"
  | "allowlist_removed"
  | "allowlist_widened"
  | "public_paths"
  | "hostname";

type Settings = Pick<AppRouteInput, "ingress" | "sourceAllowlist" | "hostnameLabel" | "zone"> & {
  access: AccessPolicy;
  rules?: { prefix: string; methods: string[]; mode: RuleMode }[] | undefined;
};

const ruleKey = (rule: { prefix: string; methods: string[] }) =>
  `${rule.prefix} ${[...rule.methods].sort().join(",")}`;

export function widening(before: Settings, after: Settings): WideningReason[] {
  const reasons: WideningReason[] = [];
  const [was, now] = [before.access, after.access];
  if (now.mode === "PUBLIC" && was.mode !== "PUBLIC") reasons.push("public");
  if (after.ingress === "WAN" && before.ingress !== "WAN") reasons.push("wan");
  if (now.members.enabled && !was.members.enabled) reasons.push("members_added");
  else if (now.members.enabled && was.members.rolesOnly && !now.members.rolesOnly)
    reasons.push("roles_removed");
  if (now.externals.enabled && !was.externals.enabled) reasons.push("externals_added");
  if (before.sourceAllowlist.length && !after.sourceAllowlist.length)
    reasons.push("allowlist_removed");
  else if (
    before.sourceAllowlist.length &&
    after.sourceAllowlist.some((entry) => !before.sourceAllowlist.includes(entry))
  )
    reasons.push("allowlist_widened");
  const wasPublic = new Set(
    (before.rules ?? []).filter((rule) => rule.mode === "PUBLIC").map(ruleKey),
  );
  if (
    now.mode !== "PUBLIC" &&
    (after.rules ?? []).some((rule) => rule.mode === "PUBLIC" && !wasPublic.has(ruleKey(rule)))
  )
    reasons.push("public_paths");
  if (after.hostnameLabel !== before.hostnameLabel || before.zone !== after.zone)
    reasons.push("hostname");
  return reasons;
}

/** One line per reason, for the confirm dialog. */
export function wideningText(reason: WideningReason, host: { before: string; after: string }) {
  switch (reason) {
    case "public":
      return `任何人都能直接開啟 ${host.after}，不需登入。`;
    case "wan":
      return "改從公開網路（WAN）連入：校外也能連到這個網址。";
    case "roles_removed":
      return "不再限制角色：任何 Keyway 帳號都能登入使用。";
    case "members_added":
      return "帳號可以登入使用。";
    case "externals_added":
      return "名單或規則允許的外部人員將能登入。";
    case "allowlist_removed":
      return "取消來源 IP 限制：任何網路都能連入。";
    case "allowlist_widened":
      return "來源 IP 限制多了新的網段，更多網路能連入。";
    case "public_paths":
      return "有路徑改為免登入，任何人都能開啟那些路徑。";
    case "hostname":
      return `網址改為 ${host.after}；舊網址 ${host.before} 會立即停止運作。`;
  }
}

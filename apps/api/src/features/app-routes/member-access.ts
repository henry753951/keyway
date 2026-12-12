/**
 * Whether a person's sign-in counts on a routed app. One rule for the agent's access check, the
 * gateway sign-in, the app directory, the token page and the access preview; the database filter
 * in `app-directory/directory.ts` mirrors the member part and is checked against the same cases
 * (`test/member-access-cases.ts`). Pure, so the agent bundle carries it too.
 */

/** Who a path's sign-in is for; NONE when several rules leave nobody. */
export type PathAudience = "ANY" | "MEMBERS" | "EXTERNALS" | "NONE";

export type MemberRule = {
  /** Members may sign in at all (`membersEnabled`). */
  enabled: boolean;
  /** Only these roles may (`memberRolesOnly`: the app's roles); null lets any account in. */
  roles: readonly string[] | null;
};

export type Member = {
  /** Active and not waiting on an MFA reset (`accountActive`). */
  active: boolean;
  roles: readonly string[];
};

/** Fixed codes; the access preview shows them as reasons. */
export type MemberDecision =
  | "any_member"
  | "role_ok"
  | "members_off"
  | "audience_externals_only"
  | "account_inactive"
  | "role_missing";

/** For external people, before their own grant is looked at. */
export type ExternalDecision = "externals_open" | "externals_off" | "audience_members_only";

/** The roles that may sign in, or null for any account. */
export const memberRoles = (
  route: { memberRolesOnly: boolean },
  appRoles: readonly string[],
): readonly string[] | null => (route.memberRolesOnly ? appRoles : null);

export const memberRule = (
  route: { membersEnabled: boolean; memberRolesOnly: boolean },
  appRoles: readonly string[],
): MemberRule => ({ enabled: route.membersEnabled, roles: memberRoles(route, appRoles) });

export const accountActive = (user: { status: string; mfaRecoveryRequired: boolean }) =>
  user.status === "ACTIVE" && !user.mfaRecoveryRequired;

export function memberDecision(
  rule: MemberRule,
  member: Member,
  audience: PathAudience = "ANY",
): MemberDecision {
  if (!rule.enabled) return "members_off";
  if (audience === "EXTERNALS" || audience === "NONE") return "audience_externals_only";
  if (!member.active) return "account_inactive";
  if (rule.roles === null) return "any_member";
  const allowed = rule.roles;
  return member.roles.some((role) => allowed.includes(role)) ? "role_ok" : "role_missing";
}

export const memberAdmitted = (
  rule: MemberRule,
  member: Member,
  audience: PathAudience = "ANY",
): boolean => {
  const decision = memberDecision(rule, member, audience);
  return decision === "any_member" || decision === "role_ok";
};

/** External people (`externalsEnabled`); their grant for this app is checked by the caller. */
export function externalDecision(
  enabled: boolean,
  audience: PathAudience = "ANY",
): ExternalDecision {
  if (!enabled) return "externals_off";
  if (audience === "MEMBERS" || audience === "NONE") return "audience_members_only";
  return "externals_open";
}

export const externalsAdmitted = (enabled: boolean, audience: PathAudience = "ANY") =>
  externalDecision(enabled, audience) === "externals_open";

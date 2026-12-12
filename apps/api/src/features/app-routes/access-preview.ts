import { compileRules, matchPath, requirementFor } from "./access-policy.ts";
import type { GatewayRoute } from "./gateway-config.ts";
import { externalDecision, memberAdmitted, memberDecision } from "./member-access.ts";

/**
 * 存取預覽: what the gateway would decide for one person, path and method, with the reasons in
 * order. It uses the same rule matcher the agent uses, so the preview and the gateway cannot
 * disagree about which rule applies. Pure (the caller loads the person and, for an external
 * person, runs the admission check).
 */

export type PreviewSubject =
  | { kind: "anonymous" }
  | { kind: "member"; active: boolean; roles: readonly string[] }
  | { kind: "guest"; admitted: boolean; reason: string };

export type PreviewOutcome =
  | "allowed"
  | "allowed_anonymous"
  | "sign_in_required"
  | "token_required"
  | "denied";

export type Preview = {
  outcome: PreviewOutcome;
  /** The app receives who it is (signed identity headers). */
  identity: boolean;
  requirement: string;
  audience: string;
  rule: { id: string; prefix: string; methods: string[] } | null;
  /** Fixed codes, in the order they were decided. */
  reasons: string[];
};

export function previewAccess(
  route: Pick<GatewayRoute, "enabled" | "access" | "rules">,
  memberRoles: readonly string[] | null,
  subject: PreviewSubject,
  uri: string,
  method: string,
): Preview {
  const reasons: string[] = [];
  const path = matchPath(uri);
  const base = { identity: false, requirement: "–", audience: "–", rule: null };
  if (!route.enabled) return { ...base, outcome: "denied", reasons: ["route_disabled"] };
  if (path === null) return { ...base, outcome: "denied", reasons: ["ambiguous_path"] };
  const need = requirementFor(compileRules(route), path, method.toUpperCase());
  const rule = need.ruleId ? route.rules.find((item) => item.id === need.ruleId) : undefined;
  reasons.push(
    rule
      ? "rule_matched"
      : need.ruleId === null && route.rules.length
        ? "rules_combined_or_default"
        : "route_default",
  );
  reasons.push(`requirement_${need.requirement.toLowerCase()}`);
  const result = (outcome: PreviewOutcome, identity: boolean): Preview => ({
    outcome,
    identity,
    requirement: need.requirement,
    audience: need.audience,
    rule: rule ? { id: rule.id, prefix: rule.prefix, methods: [...rule.methods] } : null,
    reasons,
  });
  if (need.requirement === "DENY") return result("denied", false);

  // Whether this person's sign-in counts here.
  let admitted = false;
  if (subject.kind === "member") {
    const rule = { enabled: route.access.members, roles: memberRoles };
    reasons.push(memberDecision(rule, subject, need.audience));
    admitted = memberAdmitted(rule, subject, need.audience);
  } else if (subject.kind === "guest") {
    const open = externalDecision(route.access.externals ?? false, need.audience);
    reasons.push(open === "externals_open" ? subject.reason : open);
    admitted = open === "externals_open" && subject.admitted;
  }

  if (need.requirement === "PUBLIC") {
    reasons.push(admitted ? "identity_passed" : "no_identity");
    return result(admitted ? "allowed" : "allowed_anonymous", admitted);
  }
  if (need.requirement === "TOKEN") return result("token_required", false);
  if (admitted) return result("allowed", true);
  return result(subject.kind === "anonymous" ? "sign_in_required" : "denied", false);
}

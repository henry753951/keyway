/** Only groups explicitly mapped for this application may leave the identity service. */
export function projectGroups(
  rules: ReadonlyArray<{ role: string; group: string }>,
  roles: ReadonlySet<string>,
) {
  return rules.filter((rule) => roles.has(rule.role)).map((rule) => rule.group);
}

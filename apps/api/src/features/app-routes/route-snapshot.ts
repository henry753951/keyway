import type { z } from "@hono/zod-openapi";
import { routeSnapshotSchema } from "./contracts.ts";
import { storedPolicy, storedUpstream, type RouteInput, type RouteRecord } from "./store.ts";

/**
 * A route as its editor sees it, at one revision: what history shows, what a stale save is
 * merged against and what revert restores. Pure functions only (unit-tested).
 */

/** Every field a route change can touch; also the `changed` keys of a revision. */
export const SNAPSHOT_FIELDS = [
  "name",
  "hostnameLabel",
  "zone",
  "namespace",
  "ingress",
  "customHost",
  "upstream",
  "enabled",
  "access",
  "accessRoles",
  "sourceAllowlist",
  "listed",
  "directoryRoles",
  "category",
  "rules",
  "tokenHeader",
] as const;
export type SnapshotField = (typeof SNAPSHOT_FIELDS)[number];

export type RouteSnapshot = z.infer<typeof routeSnapshotSchema>;

const sorted = (values: readonly string[]) => [...new Set(values)].sort();

/** The snapshot of a route input, normalized so equal settings compare equal. */
export function snapshotOfInput(input: RouteInput): RouteSnapshot {
  return {
    v: 1,
    name: input.name,
    hostnameLabel: input.hostnameLabel,
    zone: input.zone ?? "LAB",
    namespace: input.namespace ?? "",
    ingress: input.ingress,
    customHost: input.customHost ?? null,
    upstream: {
      scheme: input.upstream.scheme,
      host: input.upstream.host,
      port: input.upstream.port,
      insecure: input.upstream.scheme === "https" && input.upstream.insecure,
    },
    enabled: input.enabled,
    access: {
      mode: input.access.mode,
      externals: { enabled: input.access.externals?.enabled ?? false },
      members: { enabled: input.access.members.enabled, rolesOnly: input.access.members.rolesOnly },
    },
    accessRoles: sorted(input.accessRoles),
    sourceAllowlist: [...input.sourceAllowlist],
    listed: input.listed,
    directoryRoles: sorted(input.directoryRoles),
    category: input.category,
    rules: (input.rules ?? []).map((rule) => ({
      prefix: rule.prefix,
      methods: sorted(rule.methods) as RouteSnapshot["rules"][number]["methods"],
      mode: rule.mode,
      audience: rule.audience ?? "ANY",
    })),
    tokenHeader: input.tokenHeader ?? null,
  };
}

/** The snapshot of a stored route (with its app's listing and roles). */
export function snapshotOf(record: RouteRecord): RouteSnapshot {
  return snapshotOfInput({
    name: record.application.name,
    hostnameLabel: record.hostnameLabel,
    zone: record.zone,
    namespace: record.namespace,
    ingress: record.ingress,
    customHost: record.customHost,
    upstream: storedUpstream(record),
    enabled: record.enabled,
    access: storedPolicy(record),
    accessRoles: record.application.roles.map((row) => row.role.key),
    sourceAllowlist: record.sourceAllowlist,
    listed: record.application.listed,
    directoryRoles: record.application.directoryRoles.map((row) => row.role.key),
    category: record.application.category,
    rules: record.rules.map((rule) => ({
      prefix: rule.prefix,
      methods: rule.methods as RouteSnapshot["rules"][number]["methods"],
      mode: rule.mode,
      audience: rule.audience ?? "ANY",
    })),
    tokenHeader: record.tokenHeader,
  });
}

/** A snapshot read back from the database, or null when it is not one this code understands. */
export function parseSnapshot(raw: unknown): RouteSnapshot | null {
  const parsed = routeSnapshotSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function snapshotInput(snapshot: RouteSnapshot): RouteInput {
  const { v: _v, ...input } = snapshot;
  return { ...input, rules: input.rules.map((rule) => ({ ...rule })) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields whose values differ, in SNAPSHOT_FIELDS order. */
export function changedFields(before: RouteSnapshot, after: RouteSnapshot): SnapshotField[] {
  return SNAPSHOT_FIELDS.filter((field) => !same(before[field], after[field]));
}

export type MergeOutcome =
  | { ok: true; next: RouteSnapshot; changed: SnapshotField[] }
  | { ok: false; conflictingFields: SnapshotField[] };

/**
 * A save made against an older revision. `base` is what the editor saw (null when that revision
 * is no longer kept), `current` the route now, `changedSince` the fields later revisions
 * changed. Fields the editor sent unchanged from `base` are not part of the change, so they
 * never undo someone else's edit; the rest apply on top of `current` unless a later revision
 * changed the same field. Without `base` every sent field counts as changed.
 */
export function mergePatch(
  base: RouteSnapshot | null,
  current: RouteSnapshot,
  patched: RouteSnapshot,
  sent: readonly SnapshotField[],
  changedSince: ReadonlySet<string>,
): MergeOutcome {
  const intended = sent.filter((field) => !base || !same(base[field], patched[field]));
  const conflictingFields = intended.filter(
    (field) => changedSince.has(field) && !same(current[field], patched[field]),
  );
  if (conflictingFields.length) return { ok: false, conflictingFields };
  const next: RouteSnapshot = { ...current };
  for (const field of intended) Object.assign(next, { [field]: patched[field] });
  return { ok: true, next, changed: changedFields(current, next) };
}

/**
 * Revert to `target`: only the fields later revisions changed go back, so edits made outside
 * the route editor (an app rename, say) are left alone.
 */
export function revertTo(
  target: RouteSnapshot,
  current: RouteSnapshot,
  changedSince: ReadonlySet<string>,
): { next: RouteSnapshot; changed: SnapshotField[] } {
  const next: RouteSnapshot = { ...current };
  for (const field of SNAPSHOT_FIELDS)
    if (changedSince.has(field)) Object.assign(next, { [field]: target[field] });
  return { next, changed: changedFields(current, next) };
}

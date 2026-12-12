import { z } from "zod";
import { canonicalJson } from "./gateway-config.ts";
import {
  guestSchema,
  identityKeySchema,
  routeRolesSchema,
  sessionSchema,
  tokenSchema,
  userSchema,
  type AccessIndex,
  type AccessState,
} from "./gateway-access.ts";

/**
 * Signed changes between two access states, so a sign-in costs the agents a few hundred bytes
 * instead of the whole state. Keyway diffs two snapshots it built; the agent applies a delta
 * only to exactly the state it was made from (generation and digest), otherwise it asks for a
 * full snapshot. Pure functions, shared by both sides.
 */

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const ops = <T extends z.ZodType>(item: T) =>
  z
    .object({ put: z.array(item).max(100_000), del: z.array(z.string().max(64)).max(100_000) })
    .strict();

export const accessDeltaSchema = z
  .object({
    format: z.literal(2),
    kind: z.literal("delta"),
    /** The generation and content digest this delta applies to. */
    from: z.number().int().nonnegative(),
    fromDigest: hash,
    /** The generation and digest after it. */
    generation: z.number().int().nonnegative(),
    digest: hash,
    issuedAt: z.iso.datetime(),
    ops: z
      .object({
        users: ops(userSchema),
        guests: ops(guestSchema),
        sessions: ops(sessionSchema),
        tokens: ops(tokenSchema),
        routes: ops(routeRolesSchema),
      })
      .strict(),
    /** Present when the signing key changed; null removes it. */
    identityKey: identityKeySchema.nullable().optional(),
  })
  .strict();
export type AccessDelta = z.infer<typeof accessDeltaSchema>;
export type AccessContent = Omit<AccessState, "issuedAt">;

const KEYS = {
  users: (row: { id: string }) => row.id,
  guests: (row: { id: string }) => row.id,
  sessions: (row: { hash: string }) => row.hash,
  tokens: (row: { hash: string }) => row.hash,
  routes: (row: { id: string }) => row.id,
} as const;
type Collection = keyof typeof KEYS;
const COLLECTIONS = Object.keys(KEYS) as Collection[];

function diffRows<T>(before: readonly T[], after: readonly T[], key: (row: T) => string) {
  const old = new Map(before.map((row) => [key(row), canonicalJson(row)]));
  const put: T[] = [];
  const seen = new Set<string>();
  for (const row of after) {
    const id = key(row);
    seen.add(id);
    if (old.get(id) !== canonicalJson(row)) put.push(row);
  }
  const del = [...old.keys()].filter((id) => !seen.has(id)).sort();
  return { put, del };
}

/** The operations that turn `before` into `after` (both full contents). */
export function diffAccess(
  before: AccessContent,
  after: AccessContent,
): Pick<AccessDelta, "ops" | "identityKey"> {
  const result = {} as AccessDelta["ops"];
  for (const name of COLLECTIONS)
    Object.assign(result, {
      [name]: diffRows(
        before[name] as { id: string; hash: string }[],
        after[name] as { id: string; hash: string }[],
        KEYS[name] as (row: { id: string; hash: string }) => string,
      ),
    });
  const keyChanged =
    canonicalJson(before.identityKey ?? null) !== canonicalJson(after.identityKey ?? null);
  return { ops: result, ...(keyChanged && { identityKey: after.identityKey ?? null }) };
}

/** Applies `ops` to a full content (Keyway's side, and tests): the same result as the agent's. */
export function applyToContent(content: AccessContent, delta: AccessDelta): AccessContent {
  const next = { ...content, generation: delta.generation } as AccessContent;
  for (const name of COLLECTIONS) {
    const key = KEYS[name] as (row: unknown) => string;
    const rows = new Map((content[name] as unknown[]).map((row) => [key(row), row]));
    for (const id of delta.ops[name].del) rows.delete(id);
    for (const row of delta.ops[name].put) rows.set(key(row), row);
    Object.assign(next, {
      [name]: [...rows.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, row]) => row),
    });
  }
  if (delta.identityKey !== undefined) {
    if (delta.identityKey === null) delete next.identityKey;
    else next.identityKey = delta.identityKey;
  }
  return next;
}

/** Whether a delta changed what identities say (users, guests or the key). */
export const changesIdentities = (delta: AccessDelta) =>
  delta.identityKey !== undefined ||
  delta.ops.users.put.length + delta.ops.users.del.length > 0 ||
  delta.ops.guests.put.length + delta.ops.guests.del.length > 0;

/**
 * The agent's side: changes the index in place when the delta was made from exactly what it
 * holds. False leaves the index untouched (ask for a full snapshot).
 */
export function applyDelta(index: AccessIndex, delta: AccessDelta): boolean {
  if (delta.from !== index.generation || delta.fromDigest !== index.digest) return false;
  if (delta.generation < index.generation) return false;
  const { ops } = delta;
  for (const id of ops.users.del) index.users.delete(id);
  for (const row of ops.users.put) index.users.set(row.id, row);
  for (const id of ops.guests.del) index.guests.delete(id);
  for (const row of ops.guests.put) index.guests.set(row.id, row);
  for (const id of ops.sessions.del) index.sessions.delete(id);
  for (const row of ops.sessions.put) index.sessions.set(row.hash, row);
  for (const id of ops.tokens.del) index.tokens.delete(id);
  for (const row of ops.tokens.put) index.tokens.set(row.hash, row);
  for (const id of ops.routes.del) index.routes.delete(id);
  for (const row of ops.routes.put) index.routes.set(row.id, row.roles);
  if (delta.identityKey !== undefined) index.identityKey = delta.identityKey ?? undefined;
  index.generation = delta.generation;
  index.digest = delta.digest;
  index.issuedAt = Date.parse(delta.issuedAt);
  return true;
}

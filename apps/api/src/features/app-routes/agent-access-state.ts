import {
  parseAccessState,
  type AccessIndex,
  type AccessGuest,
  type AccessSession,
  type AccessState,
  type AccessUser,
} from "./gateway-access.ts";
import { accessDeltaSchema, type AccessDelta } from "./access-delta.ts";
import { IdentitySigner, unsealIdentityKey } from "./gateway-identity.ts";
import { verifyConfig } from "./gateway-config.ts";

export type SignedAccess = { generation: number; body: string; signature: string };

/** A signed access state at the current or newer generation; null when refused. */
export function acceptAccess(
  signed: SignedAccess,
  current: number | null,
  publicKey: string,
  now = Date.now(),
): AccessState | null {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return null;
  try {
    const state = parseAccessState(JSON.parse(signed.body));
    if (state.generation !== signed.generation) return null;
    if (current !== null && state.generation < current) return null;
    if (Date.parse(state.issuedAt) > now) return null;
    return state;
  } catch {
    return null;
  }
}

/** A signed delta this agent may apply (verified, not from the future); null when refused. */
export function acceptDelta(
  signed: SignedAccess,
  publicKey: string,
  now = Date.now(),
): AccessDelta | null {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return null;
  try {
    const parsed = accessDeltaSchema.safeParse(JSON.parse(signed.body));
    if (!parsed.success || parsed.data.generation !== signed.generation) return null;
    if (Date.parse(parsed.data.issuedAt) > now) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * The identity signer for an accepted state, or null when it carries no key (an API without
 * identity support) or one this agent cannot open (sealed for another agent token).
 */
export function identitySigner(
  state: Pick<AccessState, "identityKey">,
  agentToken: string,
  issuer: string,
): IdentitySigner | null {
  if (!state.identityKey) return null;
  const key = unsealIdentityKey(state.identityKey.sealed, state.identityKey.kid, agentToken);
  return key ? new IdentitySigner(key, state.identityKey.kid, issuer) : null;
}

/** A session signed in at this agent, before an access state that has decided it arrives. */
export type LocalSession = {
  /** The access generation that includes (or dropped) it, from the API; null from older ones. */
  generation: number | null;
  at: number;
  row: AccessSession;
  principal: AccessUser | AccessGuest;
};

const decidedBy = (index: AccessIndex, entry: LocalSession) =>
  entry.generation !== null ? index.generation >= entry.generation : index.issuedAt > entry.at;

/**
 * Carries local sign-ins into a newly accepted state until a state built at their generation or
 * later has decided them (included, or dropped as revoked). The signing time decides nothing:
 * The API may sign an older generation after the sign-in.
 */
export function keepLocalSessions(next: AccessIndex, local: Map<string, LocalSession>) {
  for (const [hash, entry] of local) {
    if (decidedBy(next, entry)) local.delete(hash);
    else if (!next.sessions.has(hash)) next.addSession(entry.row, entry.principal);
  }
}

/**
 * After a delta: local sign-ins it decided are settled. One the delta kept is in its `put`; one
 * it did not keep (revoked meanwhile) leaves the index.
 */
export function settleLocalSessions(
  index: AccessIndex,
  delta: AccessDelta,
  local: Map<string, LocalSession>,
) {
  const kept = new Set(delta.ops.sessions.put.map((row) => row.hash));
  for (const [hash, entry] of local) {
    if (!decidedBy(index, entry)) continue;
    local.delete(hash);
    if (!kept.has(hash)) index.sessions.delete(hash);
  }
}

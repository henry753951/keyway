import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * The sign-in chooser's flow token: which route, where to return and the agent's state, for
 * fifteen minutes (as long as the emailed link). Stateless (an HMAC under a key derived from OIDC_STORAGE_KEY); it carries no
 * secret, only what was already in the authorize URL.
 */

export const FLOW_TTL_SECONDS = 900;

const payloadSchema = z
  .object({
    r: z.uuid(),
    t: z.string().max(4096),
    s: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
    o: z.boolean(),
    e: z.number().int(),
  })
  .strict();
export type FlowPayload = { routeId: string; returnTo: string; state: string; optional: boolean };

const mac = (key: Buffer, body: string) =>
  createHmac("sha256", key).update(body).digest("base64url");

export function signFlow(key: Buffer, flow: FlowPayload, now = Date.now()): string {
  const body = Buffer.from(
    JSON.stringify({
      r: flow.routeId,
      t: flow.returnTo,
      s: flow.state,
      o: flow.optional,
      e: Math.floor(now / 1000) + FLOW_TTL_SECONDS,
    }),
  ).toString("base64url");
  return `${body}.${mac(key, body)}`;
}

/** The flow, or null when the token is forged, malformed or expired. */
export function readFlow(key: Buffer, token: string, now = Date.now()): FlowPayload | null {
  if (token.length > 6000) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(mac(key, body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = payloadSchema.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    if (parsed.e * 1000 <= now) return null;
    return { routeId: parsed.r, returnTo: parsed.t, state: parsed.s, optional: parsed.o };
  } catch {
    return null;
  }
}

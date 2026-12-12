import { z } from "zod";
import { guestSchema, userSchema } from "./gateway-access.ts";
import { probeBatchSchema } from "./probe-check.ts";

const signedConfigSchema = z.object({
  version: z.number().int(),
  body: z.string(),
  signature: z.string(),
});
const signedAccessSchema = z.object({
  generation: z.number().int(),
  body: z.string(),
  signature: z.string(),
});
/** One reply of the API's state stream; every part is optional. */
export const streamReplySchema = z.object({
  config: signedConfigSchema.optional(),
  access: signedAccessSchema
    .extend({ digest: z.string().optional(), delta: z.literal(true).optional() })
    .optional(),
  probes: probeBatchSchema.optional(),
});

/** The API's answer to a redeemed sign-in code: a member or guest session. */
export const redeemReplySchema = z.object({
  token: z.string().min(32),
  hash: z.string(),
  expiresAt: z.number().int(),
  generation: z.number().int().nonnegative().optional(),
  returnUrl: z.url(),
  /** False: 「只在這次」, a cookie that ends with the browser session. */
  persistent: z.boolean().default(true),
  principal: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("member"), user: userSchema }),
      z.object({ kind: z.literal("guest"), guest: guestSchema }),
    ])
    .optional(),
  /** Compatibility with earlier member-only APIs. */
  user: userSchema.optional(),
});

/** The stream's query: the acks, and what not to send again. */
export function streamQuery(state: {
  agentId: string;
  applied: number | null;
  /** The newest configuration received, applied or refused: the API does not resend it. */
  seen: number | null;
  access: { generation: number; digest: string } | null;
  probe: number;
  /** Ask for a (possibly empty) delta now: it renews the held state's age. */
  renew?: boolean;
  /** The release this agent runs, when the image says. */
  version?: string;
}): string {
  const query = new URLSearchParams({
    agent: state.agentId,
    probe: String(state.probe),
  });
  if (state.version) query.set("version", state.version);
  if (state.applied !== null) query.set("config", String(state.applied));
  if (state.seen !== null && state.seen !== state.applied) query.set("seen", String(state.seen));
  if (state.access) {
    query.set("access", String(state.access.generation));
    query.set("digest", state.access.digest);
    query.set("delta", "1");
    if (state.renew) query.set("renew", "1");
  }
  return query.toString();
}

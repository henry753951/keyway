import type { AuthenticatorTransport } from "@simplewebauthn/server";
import { z } from "@hono/zod-openapi";

/** WebAuthn request and response shapes shared by Passkey sign-in and registration. */
export const optionsSchema = z
  .object({
    challengeId: z.uuid(),
    options: z.object({ challenge: z.string() }),
  })
  .openapi("PasskeyOptions");
export const passkeyResponseSchema = z.object({
  challengeId: z.uuid(),
  credential: z
    .object({
      id: z.string().min(1).max(4096),
      rawId: z.string().min(1).max(4096),
      type: z.literal("public-key"),
      response: z
        .object({
          clientDataJSON: z.string(),
          attestationObject: z.string().optional(),
          authenticatorData: z.string().optional(),
          signature: z.string().optional(),
          transports: z.array(z.string()).optional(),
        })
        .passthrough(),
      clientExtensionResults: z.record(z.string(), z.unknown()),
    })
    .passthrough(),
});

/** A sign-in or re-verification assertion. */
export const passkeyAssertionSchema = passkeyResponseSchema.openapi("PasskeyAssertion");

/** Offer another device even if only local transports were recorded. */
export function passkeyAllowList(
  credentials: readonly { credentialId: string; transports: string[] }[],
) {
  return credentials.map((credential) => ({
    id: credential.credentialId,
    transports: [...new Set([...credential.transports, "hybrid"])] as AuthenticatorTransport[],
  }));
}

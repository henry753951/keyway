// A SAML application's stored settings and keys, as the SAML server reads them.
import { randomBytes } from "node:crypto";
import { credentialKey } from "../src/features/application-sso/settings.ts";
import type { Config } from "../src/lib/config.ts";
import { encryptSecret } from "../src/lib/mfa.ts";

/** Pass as `OIDC_STORAGE_KEY`; the stored signing key is encrypted under it. */
export const ssoStorageKey = randomBytes(32).toString("base64");

export function samlSso(input: {
  applicationId: string;
  metadata: string;
  key: string;
  cert: string;
  entityId: string;
  nameId?: "subject" | "username" | "email";
  encrypted?: boolean;
}) {
  const config = { OIDC_STORAGE_KEY: ssoStorageKey } as Config;
  return {
    applicationId: input.applicationId,
    settings: {
      type: "SAML" as const,
      spMetadata: input.metadata,
      nameId: input.nameId ?? "subject",
      encrypted: input.encrypted ?? false,
    },
    secretCiphertext: encryptSecret(credentialKey(config, input.applicationId), input.key),
    signingCertPem: input.cert,
    entityId: input.entityId,
    revokedAt: null,
    version: 1,
  };
}

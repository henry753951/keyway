import assert from "node:assert/strict";
import { test } from "node:test";
import { oidcSettingsSchema } from "../src/features/application-sso/contracts.ts";

test("PKCE defaults on; only confidential HTTPS clients may disable it", () => {
  const settings = {
    type: "OIDC",
    redirectUris: ["https://nas.example.com/"],
    authMethod: "client_secret_basic",
    signingAlgorithm: "RS256",
    scopes: ["openid", "profile", "email"],
  };
  assert.equal(oidcSettingsSchema.parse(settings).pkceRequired, true);
  assert.equal(oidcSettingsSchema.parse({ ...settings, pkceRequired: false }).pkceRequired, false);
  assert.equal(
    oidcSettingsSchema.safeParse({ ...settings, authMethod: "none", pkceRequired: false }).success,
    false,
  );
  assert.equal(
    oidcSettingsSchema.safeParse({
      ...settings,
      redirectUris: ["http://localhost/cb"],
      pkceRequired: false,
    }).success,
    false,
  );
  assert.equal(
    oidcSettingsSchema.safeParse({
      ...settings,
      redirectUris: ["https://*.example.com/"],
      pkceRequired: false,
    }).success,
    false,
  );
  assert.equal(oidcSettingsSchema.safeParse({ ...settings, authMethod: "none" }).success, true);
});

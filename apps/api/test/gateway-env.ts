// A complete apps gateway configuration; Keyway refuses to start with only part of it.
import { generateKeyPairSync, randomBytes } from "node:crypto";

const { privateKey } = generateKeyPairSync("ed25519");

/** Spread first, so a test's own values win. */
export const gatewayEnv = {
  APP_ROUTE_SUFFIX: "apps.example.test",
  GATEWAY_CONFIG_SIGNING_KEY: privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: randomBytes(32).toString("base64url"),
};

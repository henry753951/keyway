import type { ClientMetadata } from "oidc-provider";
import type { Config } from "../../lib/config.ts";

/**
 * The built-in `keyway` command-line client: a public native OAuth client that signs in through
 * the browser (loopback redirect) or the device authorization grant. It is a constant, not an
 * Application row, so no administrator or member can edit or impersonate it.
 */
export const CLI_CLIENT_ID = "keyway-cli";
export const CLI_SESSION_SECONDS = 60 * 60 * 24 * 30;
export const CLI_ACCESS_TOKEN_SECONDS = 300;
export const CLI_DEVICE_CODE_SECONDS = 600;
export const CLI_POLL_INTERVAL_SECONDS = 5;

/** The scope a full `keyway login` asks for (a session limited to CLI-enabled operations). */
export const CLI_FULL_SCOPE = "openid profile email roles offline_access";

export const cliClientMetadata: ClientMetadata = {
  client_id: CLI_CLIENT_ID,
  client_name: "Keyway CLI",
  application_type: "native",
  token_endpoint_auth_method: "none",
  grant_types: [
    "authorization_code",
    "refresh_token",
    "urn:ietf:params:oauth:grant-type:device_code",
  ],
  response_types: ["code"],
  // Native clients may use any loopback port with these paths (RFC 8252 §7.3).
  redirect_uris: ["http://127.0.0.1/callback", "http://[::1]/callback"],
  scope: CLI_FULL_SCOPE,
  id_token_signed_response_alg: "ES256",
  require_pkce: true,
};

/** The Keyway API audience: `${PUBLIC_ORIGIN}/api`. */
export function portalResource(config: Pick<Config, "PUBLIC_ORIGIN">): string {
  return `${new URL(config.PUBLIC_ORIGIN).origin}/api`;
}

/** Session list label: `Keyway CLI (<device name>)`, with the name stripped of control text. */
export function cliSessionLabel(deviceName: unknown): string {
  const name = sanitizeDeviceName(deviceName);
  return name ? `Keyway CLI (${name})` : "Keyway CLI";
}

/** Printable text only (no control, format or bidi characters), whitespace collapsed, ≤ 64. */
export function sanitizeDeviceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const name = [...cleaned].slice(0, 64).join("").trim();
  return name || null;
}

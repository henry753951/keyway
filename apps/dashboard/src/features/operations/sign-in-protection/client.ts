import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type SignInProtection = components["schemas"]["SignInProtection"];
export type SignInBlock = components["schemas"]["SignInBlock"];
export type TrustedNetwork = components["schemas"]["TrustedNetwork"];

const base = "/admin/sign-in-protection";
const parseOverview = parseAs(schemas.SignInProtection);
const parseNetwork = parseAs(schemas.TrustedNetwork);

/** Blocks from the last 7 days, the trusted networks and the limits. Administrators only. */
export async function loadSignInProtection(signal?: AbortSignal): Promise<SignInProtection> {
  return parseOverview(await request(base, { signal }));
}

/** 解除: the address or account may try again at once. */
export async function clearSignInBlock(id: string): Promise<void> {
  await request(`${base}/blocks/${encodeURIComponent(id)}/clear`, jsonBody("POST", {}));
}

export async function trustNetwork(cidr: string, label: string): Promise<TrustedNetwork> {
  return parseNetwork(await request(`${base}/networks`, jsonBody("POST", { cidr, label })));
}

export async function untrustNetwork(id: string): Promise<void> {
  await request(`${base}/networks/${encodeURIComponent(id)}/delete`, jsonBody("POST", {}));
}

const errors: Record<string, string> = {
  invalid_cidr: "網段格式不正確，例如 203.0.113.0/24。",
  network_too_wide: "範圍太大。IPv4 最大 /8，IPv6 最大 /32。",
  already_trusted: "這個網段已經在清單裡。",
  not_found: "這筆資料已不存在，請重新整理。",
};
export const protectionError = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? errors[error.code]
    : undefined;

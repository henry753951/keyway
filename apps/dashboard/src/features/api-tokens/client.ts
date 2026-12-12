import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type ApiToken = components["schemas"]["ApiToken"];
export type ApiTokenList = components["schemas"]["ApiTokenList"];
export type ApiScope = ApiToken["scopes"][number];
export type CreatedApiToken = components["schemas"]["CreatedApiToken"];

const parseList = parseAs(schemas.ApiTokenList);
const parseCreated = parseAs(schemas.CreatedApiToken);

/** The person's own API tokens, or everyone's for administrators (who may only revoke). */
export type ApiTokenScope = "me" | "admin";
const base = (scope: ApiTokenScope) => (scope === "me" ? "/me/api-tokens" : "/admin/api-tokens");

export async function getApiTokens(scope: ApiTokenScope, signal?: AbortSignal) {
  return parseList(await request(base(scope), { signal }));
}
export async function createApiToken(input: {
  name: string;
  scopes: ApiScope[];
  expiresInDays: number;
}) {
  return parseCreated(await request("/me/api-tokens", jsonBody("POST", input)));
}
export async function rotateApiToken(id: string, overlapHours: number) {
  return parseCreated(
    await request(
      `/me/api-tokens/${encodeURIComponent(id)}/rotate`,
      jsonBody("POST", { overlapHours }),
    ),
  );
}
export async function revokePreviousApiToken(id: string) {
  parseAs(schemas.Ok)(
    await request(`/me/api-tokens/${encodeURIComponent(id)}/revoke-previous`, jsonBody("POST", {})),
  );
}
export async function revokeApiToken(scope: ApiTokenScope, id: string) {
  await request(`${base(scope)}/${encodeURIComponent(id)}/revoke`, jsonBody("POST", {}));
}

export const apiTokenErrors: Record<string, string> = {
  too_many_tokens: "使用中的 API 權杖已達上限。先撤銷用不到的再建立。",
};

export const apiTokenEnded = (token: ApiToken, now = Date.now()) =>
  Boolean(token.revokedAt) || Date.parse(token.expiresAt) <= now;

/** Days left when a working token expires within 14 days, else null. */
export function apiTokenExpiresSoon(token: ApiToken, now = Date.now()): number | null {
  if (apiTokenEnded(token, now)) return null;
  const left = Date.parse(token.expiresAt) - now;
  return left <= 14 * 86_400_000 ? Math.ceil(left / 86_400_000) : null;
}

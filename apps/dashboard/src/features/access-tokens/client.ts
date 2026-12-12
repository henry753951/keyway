import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type AccessToken = components["schemas"]["AccessToken"];
export type AccessTokenList = components["schemas"]["AccessTokenList"];
export type TokenRoute = components["schemas"]["AccessTokenRoute"];
export type NewToken = components["schemas"]["NewAccessToken"];
export type NewServiceToken = components["schemas"]["NewServiceToken"];
export type CreatedToken = components["schemas"]["CreatedAccessToken"];

const parseToken = parseAs(schemas.AccessToken);
const parseList = parseAs(schemas.AccessTokenList);
const parseCreated = parseAs(schemas.CreatedAccessToken);

/** Where a page's requests go: the person's own tokens, or all of them for admins. */
export type TokenScope = "me" | "admin";
const base = (scope: TokenScope) => (scope === "me" ? "/me/access-tokens" : "/admin/access-tokens");

export async function getTokens(scope: TokenScope, signal?: AbortSignal) {
  return parseList(await request(base(scope), { signal }));
}
export async function createToken(scope: TokenScope, input: NewToken | NewServiceToken) {
  return parseCreated(await request(base(scope), jsonBody("POST", input)));
}
export async function rotateToken(scope: TokenScope, id: string, overlapHours: number) {
  return parseCreated(
    await request(
      `${base(scope)}/${encodeURIComponent(id)}/rotate`,
      jsonBody("POST", { overlapHours }),
    ),
  );
}
export async function revokePreviousToken(scope: TokenScope, id: string) {
  parseAs(schemas.Ok)(
    await request(`${base(scope)}/${encodeURIComponent(id)}/revoke-previous`, jsonBody("POST", {})),
  );
}
export async function revokeToken(scope: TokenScope, id: string) {
  await request(`${base(scope)}/${encodeURIComponent(id)}/revoke`, jsonBody("POST", {}));
}
export async function setTokenLimit(id: string, rateLimit: number | null) {
  return parseToken(
    await request(
      `/admin/access-tokens/${encodeURIComponent(id)}`,
      jsonBody("PATCH", { rateLimit }),
    ),
  );
}

export const tokenErrors: Record<string, string> = {
  invalid_token_request: "選了無法使用權杖的路由，或到期日已經過去。請重新整理後再試。",
};

const DAY = 86_400_000;
/** Never used for 90 days (or never used since created 90 days ago). */
export const idle = (token: AccessToken, now = Date.now()) =>
  !token.revokedAt && now - Date.parse(token.lastUsedAt ?? token.createdAt) > 90 * DAY;
export const expired = (token: AccessToken, now = Date.now()) =>
  token.expiresAt !== null && Date.parse(token.expiresAt) <= now;

import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import type { AccessToken } from "@/features/access-tokens/client";

/** 存取 pages of a route: 存取預覽, 登出所有人 and its service tokens. */

export type AccessPreview = components["schemas"]["AccessPreview"];
export type AccessPreviewInput = components["schemas"]["AccessPreviewInput"];
export type { AccessToken };
export type NewRouteServiceToken = components["schemas"]["NewRouteServiceToken"];

const base = (id: string) => `/admin/app-routes/${encodeURIComponent(id)}`;
const parseCreated = parseAs(schemas.CreatedAccessToken);

export async function previewRouteAccess(
  id: string,
  input: AccessPreviewInput,
): Promise<AccessPreview> {
  return parseAs(schemas.AccessPreview)(
    await request(`${base(id)}/access-preview`, {
      ...jsonBody("POST", input),
      invalidate: false,
    }),
  );
}

export async function revokeRouteSessions(
  id: string,
): Promise<{ members: number; guests: number }> {
  const { members, guests } = parseAs(schemas.RouteSessionsRevoked)(
    await request(`${base(id)}/sessions/revoke`, jsonBody("POST", {})),
  );
  return { members, guests };
}

export async function loadServiceTokens(id: string, signal: AbortSignal): Promise<AccessToken[]> {
  return parseAs(schemas.RouteServiceTokens)(
    await request(`${base(id)}/service-tokens`, { signal }),
  ).items;
}

export async function createServiceToken(
  id: string,
  input: NewRouteServiceToken,
): Promise<{ token: string; item: AccessToken }> {
  return parseCreated(await request(`${base(id)}/service-tokens`, jsonBody("POST", input)));
}

export async function rotateServiceToken(
  id: string,
  tokenId: string,
  overlapHours: number,
): Promise<{ token: string; item: AccessToken }> {
  return parseCreated(
    await request(
      `${base(id)}/service-tokens/${encodeURIComponent(tokenId)}/rotate`,
      jsonBody("POST", { overlapHours }),
    ),
  );
}

export async function revokePreviousServiceToken(id: string, tokenId: string) {
  parseAs(schemas.Ok)(
    await request(
      `${base(id)}/service-tokens/${encodeURIComponent(tokenId)}/revoke-previous`,
      jsonBody("POST", {}),
    ),
  );
}
export async function revokeServiceToken(id: string, tokenId: string): Promise<void> {
  await request(
    `${base(id)}/service-tokens/${encodeURIComponent(tokenId)}/revoke`,
    jsonBody("POST", {}),
  );
}

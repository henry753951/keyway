import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type SsoSettings = components["schemas"]["ApplicationSsoSettings"];
export type SsoView = components["schemas"]["ApplicationSso"];
const parseView = parseAs(schemas.ApplicationSso);
const path = (id: string) => `/admin/apps/${encodeURIComponent(id)}/sso`;
export async function getSso(id: string, signal?: AbortSignal): Promise<SsoView> {
  return parseView(await request(path(id), { signal }));
}
export async function saveSso(
  id: string,
  version: number,
  settings: SsoSettings,
): Promise<SsoView> {
  return parseView(await request(path(id), jsonBody("PUT", { version, settings })));
}
export async function changeCredential(
  id: string,
  version: number,
  operation: "rotate" | "revoke",
): Promise<SsoView> {
  return parseView(await request(`${path(id)}/${operation}`, jsonBody("POST", { version })));
}
/** Plaintext is held by the open component only; never put it in Query or persistent storage. */
export async function revealSecret(
  id: string,
  version: number,
  signal?: AbortSignal,
): Promise<string> {
  return parseAs(schemas.ApplicationSsoSecret)(
    await request(`${path(id)}/secret`, {
      ...jsonBody("POST", { version }),
      signal,
      invalidate: false,
    }),
  ).secret;
}

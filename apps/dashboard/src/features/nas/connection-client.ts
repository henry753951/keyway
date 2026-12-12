import { ApiError, jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

/** The saved NAS connection (GET /admin/nas/connection); the password is never part of it. */
export type NasConnection = components["schemas"]["NasConnection"];
export type NasCertificate = components["schemas"]["NasCertificate"];
export type NasTrustInput = components["schemas"]["NasTrustInput"];
export type NasConnectionErrorCode = components["schemas"]["NasConnectionError"]["error"];

const base = "/admin/nas/connection";
const parseConnection = parseAs(schemas.NasConnection);
const parseCertificate = parseAs(schemas.NasCertificate);
/** A same-origin write without a body (the header marks it as the dashboard's own request). */
const bodiless = (method: string): RequestInit => ({
  method,
  headers: { "X-Requested-With": "XMLHttpRequest" },
});

export async function getNasConnection(signal?: AbortSignal): Promise<NasConnection> {
  return parseConnection(await request(base, { signal }));
}

/** The certificate as DSM presents it now; nothing is trusted until the admin confirms it. */
export async function probeNasCertificate(origin: string): Promise<NasCertificate> {
  return parseCertificate(
    await request(`${base}/probe-certificate`, {
      ...jsonBody("POST", { origin }),
      invalidate: false,
    }),
  );
}

/** Saves the connection; needs a recent sign-in (ApiError code `recent_login_required`). */
export async function saveNasConnection(input: {
  origin: string;
  username: string;
  password: string;
  trust: NasTrustInput;
}): Promise<NasConnection> {
  return parseConnection(await request(base, jsonBody("PUT", input)));
}

/** Signs in with the saved connection and checks the connector's standing. */
export async function testNasConnection(): Promise<void> {
  await request(`${base}/test`, { ...jsonBody("POST", {}), invalidate: false });
}

/** Removes the saved connection (needs a recent sign-in). NAS accounts and files stay. */
export async function disconnectNasConnection(): Promise<void> {
  await request(base, bodiless("DELETE"));
}

export async function setNasAutomaticSync(enabled: boolean): Promise<NasConnection> {
  return parseConnection(await request(`${base}/sync`, jsonBody("PUT", { enabled })));
}

/** The stable error code of a failed connection request, or null for anything else. */
export function nasRequestCode(error: unknown): string | null {
  return error instanceof ApiError && typeof error.code === "string" ? error.code : null;
}

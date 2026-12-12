import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";

/** A change waiting for the new address to confirm. */
export type PendingEmail = { email: string; expiresAt: string };

const parsePending = (value: unknown): PendingEmail | null =>
  parseAs(schemas.EmailChangePending)(value).pending;
const parseStarted = parseAs(schemas.EmailChangeStarted);
const parseChanged = (value: unknown) => parseAs(schemas.EmailChanged)(value).email;

/** The owner's open request from this session (to resume the code step). */
export async function getMyPendingEmail(signal?: AbortSignal) {
  return parsePending(await request("/me/email", { signal }));
}
/** Needs a recent verification; mails a code to the new address. */
export async function startMyEmailChange(email: string) {
  return parseStarted(
    await request("/me/email", { ...jsonBody("POST", { email }), invalidate: false }),
  );
}
export async function verifyMyEmailChange(code: string): Promise<string> {
  return parseChanged(await request("/me/email/verify", jsonBody("POST", { code })));
}

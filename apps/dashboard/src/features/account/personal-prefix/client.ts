import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";

/** 個人網址: the member's prefix, its zone suffixes and how many routes sit under it. */
export type PersonalPrefix = {
  prefix: string;
  suffixes: string[];
  wildcards: string[];
  routes: number;
};

export type PrefixPreview = {
  from: string;
  to: string;
  problem: string | null;
  routes: { id: string; hostname: string; newHostname: string }[];
};

const parsePrefix = parseAs(schemas.PersonalPrefix);
const parsePreview = parseAs(schemas.PersonalPrefixPreview);
const parseChanged = parseAs(schemas.PersonalPrefixChanged);
const parseOverview = parseAs(schemas.PersonalPrefixOverview);

/**
 * The prefix API for the signed-in member (no `userId`) or, for an administrator, a member
 * (`userId`). Both paths share the same answers; the server authorizes the target.
 */
function base(userId?: string) {
  return userId
    ? `/admin/users/${encodeURIComponent(userId)}/personal-prefix`
    : "/me/personal-prefix";
}

export async function getPersonalPrefix(
  userId?: string,
  signal?: AbortSignal,
): Promise<PersonalPrefix> {
  return parsePrefix(await request(base(userId), { signal }));
}

/** Checks a candidate without changing anything: the problem (if any) and every address that moves. */
export async function previewPersonalPrefix(
  prefix: string,
  userId?: string,
): Promise<PrefixPreview> {
  const query = new URLSearchParams({ prefix });
  return parsePreview(await request(`${base(userId)}/preview?${query}`));
}

/** Moves the prefix; the server refuses when the prefix shown is no longer current. */
export async function changePersonalPrefix(
  input: { prefix: string; expectedPrefix: string },
  userId?: string,
) {
  return parseChanged(await request(base(userId), jsonBody("PATCH", input)));
}

/** The member's own prefix (kept for the account page). */
export const getMyPersonalPrefix = (signal?: AbortSignal) => getPersonalPrefix(undefined, signal);

/** Administrators: prefixes retained after account removal. */
export async function loadPersonalPrefixOverview(signal?: AbortSignal) {
  return parseOverview(await request("/admin/personal-prefixes", { signal }));
}

/** The zone a member's 個人網址 shows under: the `apps.` suffix (the first one, if none). */
export const appsSuffix = (suffixes: string[]) =>
  suffixes.find((suffix) => suffix.startsWith("apps.")) ?? suffixes[0] ?? "";

/** Administrators: frees a reserved prefix so the next holder can take it. */
export async function releaseReservedPrefix(prefix: string) {
  return request(`/admin/personal-prefixes/${encodeURIComponent(prefix)}/release`, {
    method: "POST",
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
}

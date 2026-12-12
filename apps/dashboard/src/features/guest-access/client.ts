import type * as z from "zod/mini";
import { schemas, webUrl } from "@/api/contract";
import type { components } from "@/api/schema.gen";

/**
 * The sign-in chooser and the guest page talk to Keyway without a member session, so they use
 * plain requests: a 401 here means "not signed in as a guest", never "your session ended".
 */

export type SignInInfo = components["schemas"]["GuestSignInInfo"];
export type LinkInfo = components["schemas"]["GuestLinkInfo"];
export type GuestMe = components["schemas"]["GuestMe"];
export type Next = components["schemas"]["GuestNext"];

export type Answer<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; remaining?: number; retryAfter?: number };

async function call<T>(
  schema: z.ZodMiniType<T>,
  path: string,
  body?: unknown,
  /** The links the browser will follow: same-site pages or web addresses only. */
  safe: (data: T) => T = (data) => data,
  /** Request headers to add (the sign-in human check). */
  extra: Record<string, string> = {},
): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...extra,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, status: 0, error: "network" };
  }
  const data: unknown = await response.json().catch(() => undefined);
  if (response.ok) {
    const parsed = schema.safeParse(data);
    if (parsed.success)
      try {
        return { ok: true, data: safe(parsed.data) };
      } catch {
        // An unsafe link is answered like any reply that does not match.
      }
    return { ok: false, status: response.status, error: "unknown" };
  }
  const record = (data ?? {}) as { error?: unknown; remaining?: unknown };
  const retryAfter = Number(response.headers.get("Retry-After"));
  return {
    ok: false,
    status: response.status,
    error: typeof record.error === "string" ? record.error : "unknown",
    ...(typeof record.remaining === "number" && { remaining: record.remaining }),
    ...(response.status === 429 && retryAfter > 0 && { retryAfter }),
  };
}

const safeNext = (next: Next): Next =>
  next.next === "redirect" ? { ...next, url: safeHref(next.url) } : next;

function safeHref(value: string, member = false) {
  if (value.includes("\\") || value.startsWith("//") || value.trim() !== value)
    throw new Error("unsafe");
  if (value.startsWith("/")) {
    const url = new URL(value, "https://local.invalid");
    if (url.origin !== "https://local.invalid" || (member && url.pathname !== "/login"))
      throw new Error("unsafe");
    return value;
  }
  if (member || !/^https?:\/\//i.test(value)) throw new Error("unsafe");
  return webUrl(value);
}
export const guestApi = {
  options: () => call(schemas.EmailSignIn, "/auth/email"),
  info: (f: string) =>
    call(
      schemas.GuestSignInInfo,
      `/gateway/sign-in?f=${encodeURIComponent(f)}`,
      undefined,
      (info) => ({
        ...info,
        returnUrl: safeHref(info.returnUrl),
        memberLoginUrl: safeHref(info.memberLoginUrl, true),
      }),
    ),
  start: (f: string, email: string, headers: Record<string, string> = {}) =>
    call(
      schemas.GuestCodeSent,
      "/gateway/sign-in/external/start",
      { f, email },
      undefined,
      headers,
    ),
  verify: (f: string, code: string, stay: number) =>
    call(schemas.GuestNext, "/gateway/sign-in/external/verify", { f, code, stay }, safeNext),
  link: (token: string) =>
    call(schemas.GuestLinkInfo, `/gateway/sign-in/link?token=${encodeURIComponent(token)}`),
  useLink: (token: string, stay: number) =>
    call(schemas.GuestNext, "/gateway/sign-in/external/link", { token, stay }, safeNext),
  proceed: (f: string, name?: string | null) =>
    call(
      schemas.GuestNext,
      "/gateway/sign-in/external/continue",
      { f, ...(name !== undefined && { name }) },
      safeNext,
    ),
  request: (f: string, message: string | null) =>
    call(schemas.Ok, "/gateway/sign-in/external/request", { f, message }),
  me: () =>
    call(schemas.GuestMe, "/guest/me", undefined, (me) => ({
      ...me,
      apps: me.apps.map((app) => ({ ...app, url: safeHref(app.url) })),
    })),
  signOut: () => call(schemas.Ok, "/guest/sign-out", {}),
};

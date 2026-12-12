// Generated OpenAPI types define the contract; the generated Zod schemas check untrusted JSON
// against it at runtime. A few parsers here add what the browser must not trust the API for
// (link schemes, provider hosts).
import * as z from "zod/mini";
import { UserFacingError } from "@/lib/errors";
import type { components } from "./schema.gen";
import { schemas } from "./schemas.zod.gen";

export { schemas };

/**
 * The signed-in person. GET /me adds what the shell paints first (the phone tab bar); a sign-in
 * reply is the plain account, so the shell reads /me when it has none.
 */
export type Me = components["schemas"]["User"] & { tabBar?: TabBar };
export type TabBar = components["schemas"]["TabBar"];
export type TabBarUpdate = components["schemas"]["TabBarUpdate"];
export type Passkey = components["schemas"]["Passkey"];
export type ReauthStatus = components["schemas"]["ReauthStatus"];
export type ReauthResult = components["schemas"]["ReauthResult"];
export type AccountSession = components["schemas"]["Session"];
export type Application = components["schemas"]["Application"];
export type DirectoryApp = components["schemas"]["DirectoryApplication"];
export type AdminApp = components["schemas"]["AdminApplication"];
export type AdminUser = components["schemas"]["User"];
export type UserPage = components["schemas"]["UserPage"];
export type UserListItem = components["schemas"]["UserListItem"];
export type AuditEvent = components["schemas"]["AuditEvent"];
export type OAuthProvider = components["schemas"]["OAuthProvider"];
export type LinkedIdentity = components["schemas"]["LinkedIdentity"];
export type ProviderKey = OAuthProvider["provider"];
export type MfaStatus = components["schemas"]["MfaStatus"];
export type TotpSetup = components["schemas"]["TotpSetup"];
export type UserSecurity = components["schemas"]["UserSecurity"];
export type AssignedRole = components["schemas"]["CreateUser"]["roles"][number];
export const assignedRoles = ["member", "admin"] as const satisfies readonly AssignedRole[];
export function isAssignedRole(role: string): role is AssignedRole {
  return assignedRoles.some((value) => value === role);
}

export type SyncJob = components["schemas"]["SyncJob"];
export type SyncOverview = components["schemas"]["SyncOverview"];

const mismatch = () => new UserFacingError("API 回應格式不符。請確認前後端契約。");

/** A parser for one response shape; a reply that does not match is an error the person sees. */
export function parseAs<T>(schema: z.ZodMiniType<T>): (value: unknown) => T {
  return (value) => {
    const result = schema.safeParse(value);
    if (!result.success) {
      console.warn("API response does not match the contract", result.error.issues);
      throw mismatch();
    }
    return result.data;
  };
}

/** The same for a list of one schema. */
export const parseListOf = <T>(schema: z.ZodMiniType<T>) => parseAs(z.array(schema));

export const parseMe = parseAs(schemas.User);
export const parseFullMe = parseAs(schemas.Me);
export const parseTabBar = parseAs(schemas.TabBar);
export const parsePasskey = parseAs(schemas.Passkey);
export const parsePasskeys = parseListOf(schemas.Passkey);
export const parseReauthStatus = parseAs(schemas.ReauthStatus);
export const parseReauthResult = parseAs(schemas.ReauthResult);

/** The app a sign-in continues to, as the API names it; `name` is null when it cannot. */
export type SignInDestination = components["schemas"]["SignInDestination"];
export const parseSignInDestination = parseAs(schemas.SignInDestination);
export const parseOAuthProviders = parseListOf(schemas.OAuthProvider);
export const parseIdentities = parseListOf(schemas.LinkedIdentity);

/** A provider authorization URL; only the two known provider hosts are accepted. */
export function parseOAuthRedirect(value: unknown): string {
  const url = new URL(parseAs(schemas.OAuthRedirect)(value).url);
  if (url.protocol !== "https:" || !["github.com", "discord.com"].includes(url.hostname))
    throw mismatch();
  return url.href;
}

export const parseMfaStatus = parseAs(schemas.MfaStatus);

export function parseTotpSetup(value: unknown): TotpSetup {
  const setup = parseAs(schemas.TotpSetup)(value);
  if (!setup.uri.startsWith("otpauth://totp/")) throw mismatch();
  return setup;
}

export const parseRecoveryCodes = (value: unknown) => parseAs(schemas.RecoveryCodes)(value).codes;
export const parseUserSecurity = parseAs(schemas.UserSecurity);
export const parseSessions = parseListOf(schemas.Session);

/** Only web addresses are opened from the dashboard: never `javascript:` or `data:`. */
export function webUrl(url: string): string {
  try {
    if (!["http:", "https:"].includes(new URL(url).protocol)) throw new TypeError("unsafe");
  } catch {
    throw new UserFacingError("應用網址不安全或格式不符。");
  }
  return url;
}

const safeMaintenance = (maintenance: DirectoryApp["maintenance"]) =>
  maintenance && {
    ...maintenance,
    alternativeUrl: maintenance.alternativeUrl && webUrl(maintenance.alternativeUrl),
  };
const safeLinks = <T extends { url: string; iconId: string | null }>(links: T[]) =>
  links.map((link) => ({ ...link, url: webUrl(link.url), iconId: safeIconId(link.iconId) }));
/** Icon IDs end up in a request path. */
const safeIconId = (id: string | null) => {
  if (id !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    throw mismatch();
  return id;
};

export const parseApps = (value: unknown): Application[] =>
  parseListOf(schemas.Application)(value).map((app) => ({ ...app, url: webUrl(app.url) }));

export const parseDirectoryApps = (value: unknown): DirectoryApp[] =>
  parseListOf(schemas.DirectoryApplication)(value).map((app) => ({
    ...app,
    url: webUrl(app.url),
    iconId: safeIconId(app.iconId),
    maintenance: safeMaintenance(app.maintenance),
    links: safeLinks(app.links),
  }));

export const parseAdminApps = (value: unknown): AdminApp[] =>
  parseListOf(schemas.AdminApplication)(value).map((app) => ({
    ...app,
    url: webUrl(app.url),
    iconId: safeIconId(app.iconId),
    maintenance: safeMaintenance(app.maintenance),
    links: safeLinks(app.links),
  }));

export const parseUsers = parseListOf(schemas.User);
export const parseUserPage = parseAs(schemas.UserPage);
export const parseAudit = parseListOf(schemas.AuditEvent);
export const parseSyncJobs = parseListOf(schemas.SyncJob);
export const parseSyncOverview = parseAs(schemas.SyncOverview);
export type AppConsent = components["schemas"]["AppConsent"];
export const parseAppConsents = parseListOf(schemas.AppConsent);

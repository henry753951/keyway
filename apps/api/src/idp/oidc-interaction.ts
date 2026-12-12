import { consentOwnerInclude } from "../features/account/app-consent.ts";
import { mappedAccount, type AccountMappings } from "./account-mapping.ts";
import type { IncomingMessage } from "node:http";
import type Provider from "oidc-provider";
import type { Db } from "../lib/db.ts";
import {
  cookieFromHeader,
  isActiveSession,
  sessionCookieName,
  sessionDigest,
} from "../lib/security.ts";
import { returnApp, type ReturnApp } from "./pages.ts";
import { isSameOriginPost } from "./same-origin.ts";

export type InteractionDetails = Awaited<ReturnType<Provider["interactionDetails"]>>;

/** The central session behind this browser, with the roles that admit it to apps. */
export async function centralSession(db: Db, req: IncomingMessage, publicOrigin: string) {
  const token = cookieFromHeader(req.headers.cookie, sessionCookieName(publicOrigin));
  return token
    ? db.session.findUnique({
        where: { tokenHash: sessionDigest(token) },
        include: { user: { include: { roles: { include: { role: true } } } } },
      })
    : null;
}

export type CentralSession = NonNullable<Awaited<ReturnType<typeof centralSession>>>;

/** Why a sign-in to an app cannot go on now; `back` is the app's own way back, when known. */
export type InteractionRefusal =
  | { kind: "method_not_allowed" }
  | { kind: "invalid_request" }
  | { kind: "app_paused" }
  | { kind: "login_needed" }
  | { kind: "not_permitted"; appName: string }
  | { kind: "nas_account_needed"; appName: string }
  | { kind: "cross_site"; back?: ReturnApp | undefined }
  | { kind: "session_changed"; back?: ReturnApp | undefined }
  | { kind: "invalid_grant"; back?: ReturnApp | undefined }
  | { kind: "unsupported_prompt"; back?: ReturnApp | undefined }
  | { kind: "expired" };

/** The person may sign in to this client now, on this central session. */
export type InteractionAllowed = {
  kind: "allowed";
  prompt: "login" | "consent";
  clientId: string;
  app: {
    id: string;
    name: string;
    owner: { id: string; displayName: string; roles: { role: { key: string } }[] } | null;
  };
  session: CentralSession;
  details: InteractionDetails;
  back?: ReturnApp | undefined;
};

export type InteractionOutcome = InteractionAllowed | InteractionRefusal;

/**
 * Can this browser's central session sign in to the client of this interaction now? Reads the
 * request, the interaction and the database; writes nothing and never answers the request.
 * A thrown error (an unknown or finished interaction) is the caller's `expired`.
 */
export async function decideInteraction(
  db: Db,
  request: {
    req: IncomingMessage;
    publicOrigin: string;
    issuerOrigin: string;
    mappings?: AccountMappings | undefined;
    details: () => Promise<InteractionDetails>;
  },
): Promise<InteractionOutcome> {
  const { req } = request;
  if (req.method !== "GET" && req.method !== "POST") return { kind: "method_not_allowed" };
  const details = await request.details();
  const clientId = details.params.client_id;
  if (typeof clientId !== "string") return { kind: "invalid_request" };
  const app = await db.application.findUnique({
    where: { oidcClientId: clientId },
    include: { ...consentOwnerInclude, roles: { include: { role: true } } },
  });
  if (!app || !app.enabled || app.type !== "OIDC") return { kind: "app_paused" };
  const back = returnApp(app);
  const session = await centralSession(db, req, request.publicOrigin);
  if (!isActiveSession(session)) return { kind: "login_needed" };
  const userRoles = new Set(session.user.roles.map((row) => row.role.key));
  const nasAccount = app.requiresNasAccount
    ? await db.nasAccount.findUnique({ where: { userId: session.userId } })
    : null;
  if (
    mappedAccount(request.mappings, app, session.userId, userRoles) === null ||
    !app.roles.some((rule) => userRoles.has(rule.role.key))
  )
    return { kind: "not_permitted", appName: app.name };
  if (
    app.requiresNasAccount &&
    (!nasAccount ||
      nasAccount.status !== "ACTIVE" ||
      nasAccount.nasUid === null ||
      session.user.nasTier !== nasAccount.tier)
  )
    return { kind: "nas_account_needed", appName: app.name };
  // Registered first-party apps: a valid central session with an app role completes the
  // login and consent prompts in one server-side step (no confirmation page). POST stays
  // accepted for older pages, with the same-origin check.
  if (req.method === "POST" && !isSameOriginPost(req.headers, request.issuerOrigin))
    return { kind: "cross_site", back };
  const prompt = details.prompt.name;
  if (prompt !== "login" && details.session?.accountId !== session.userId)
    return { kind: "session_changed", back };
  if (prompt !== "login" && prompt !== "consent") return { kind: "unsupported_prompt", back };
  return { kind: "allowed", prompt, clientId, session, details, back, app };
}

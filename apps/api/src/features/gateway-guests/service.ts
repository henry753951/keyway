import { randomBytes, randomInt } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import type { Mailer } from "../../lib/mail.ts";
import { codeDigest, equalHex } from "../../lib/security.ts";
import { routeSuffixes, type RouteSuffixes } from "../app-routes/suffixes.ts";
import { admission, boundedStay, guestKeys, type GuestKeys } from "./admission.ts";
import { readFlow, signFlow, type FlowPayload } from "./flow-token.ts";
import { GuestMailQueue, guestMail } from "./mail.ts";
import {
  admit,
  createPortalSession,
  currentPortalSession,
  guestRoute,
  isMemberEmail,
  issueGuestCode,
  tokenDigest,
  type GuestRoute,
} from "./store.ts";

/**
 * External people signing in to routed apps: their cookies on the Keyway origin, the emailed
 * code and link, admission and the sign-in code handed to the gateway agent. The HTTP routes
 * (sign-in-routes.ts) and Keyway's authorize endpoint both use it.
 */

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_CODE_ATTEMPTS = 5;

/** What the chooser does next after a step. */
export type Next =
  | { next: "redirect"; url: string }
  | { next: "name"; required: boolean }
  | { next: "request"; status: "none" | "pending" | "declined" }
  | { next: "denied" }
  | { next: "member_email" };

export type GuestService = ReturnType<typeof createGuestService>;

export function createGuestService(db: Db, config: Config, mailer: Mailer | null) {
  const keys: GuestKeys | null = config.OIDC_STORAGE_KEY
    ? guestKeys(config.OIDC_STORAGE_KEY)
    : null;
  const suffixes: RouteSuffixes | null = routeSuffixes(config);
  const mail = new GuestMailQueue(mailer);
  const secure = new URL(config.PUBLIC_ORIGIN).protocol === "https:";
  const names = secure
    ? { guest: "__Host-keyway_guest", flow: "__Host-keyway_gflow" }
    : { guest: "keyway_guest_dev", flow: "keyway_gflow_dev" };

  const cookieOptions = (maxAge?: number) => ({
    path: "/",
    httpOnly: true,
    secure,
    sameSite: "Lax" as const,
    ...(maxAge !== undefined && { maxAge }),
  });

  return {
    /** Off when Keyway lacks the storage key, route suffix or mailer. */
    get available() {
      return Boolean(keys && suffixes && mailer);
    },
    keys: keys!,
    suffixes: suffixes!,
    mail,
    names,

    flowToken: (flow: FlowPayload) => signFlow(keys!.flow, flow),
    readFlow: (token: string) => (keys ? readFlow(keys.flow, token) : null),
    route: (routeId: string) => guestRoute(db, suffixes!, routeId),

    /** The guest signed in on this browser (Keyway origin), if any. */
    async session(c: Context) {
      return currentPortalSession(db, getCookie(c, names.guest));
    },

    /** A new random value for this browser's sign-in flow; only its hash is stored. */
    newBrowserFlow(c: Context) {
      const value = randomBytes(32).toString("base64url");
      setCookie(c, names.flow, value, cookieOptions(15 * 60));
      return tokenDigest(value);
    },
    browserFlow(c: Context): string | null {
      const value = getCookie(c, names.flow);
      return value && value.length <= 100 ? tokenDigest(value) : null;
    },

    /** Sends the code and link, or (when the address cannot get in) a neutral notice. */
    async sendCode(route: GuestRoute, email: string, browserHash: string, flow: string) {
      const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
      const link = randomBytes(32).toString("base64url");
      const id = crypto.randomUUID();
      await db.externalSignInFlow.create({
        data: {
          id,
          routeId: route.id,
          email,
          codeHash: codeDigest(config.OTP_SECRET, id, code),
          linkHash: tokenDigest(link),
          browserHash,
          flow,
          expiresAt: new Date(Date.now() + CODE_TTL_MS),
        },
      });
      const grant = await db.externalGrant.findUnique({
        where: { routeId_email: { routeId: route.id, email } },
        select: { status: true, expiresAt: true },
      });
      const possible =
        admission(grant, route.policy.patterns, email, new Date()).admitted ||
        route.policy.requestAccess;
      const url = new URL(`/g/l/${link}`, config.PUBLIC_ORIGIN).href;
      mail.push(
        email,
        possible ? guestMail.code(route.name, code, url) : guestMail.notice(route.name),
      );
    },

    /** Checks a code against the newest flow of this browser for the route. */
    async checkCode(routeId: string, browserHash: string, token: string, code: string) {
      const flow = await db.externalSignInFlow.findFirst({
        where: { routeId, browserHash, flow: token, consumedAt: null },
        orderBy: { createdAt: "desc" },
      });
      if (!flow) return { error: "code_expired" as const };
      if (flow.expiresAt <= new Date()) return { error: "code_expired" as const };
      if (flow.attempts >= MAX_CODE_ATTEMPTS) return { error: "too_many_attempts" as const };
      if (
        !/^\d{6}$/.test(code) ||
        !equalHex(flow.codeHash, codeDigest(config.OTP_SECRET, flow.id, code))
      ) {
        const updated = await db.externalSignInFlow.update({
          where: { id: flow.id },
          data: { attempts: { increment: 1 } },
        });
        const remaining = Math.max(0, MAX_CODE_ATTEMPTS - updated.attempts);
        return remaining
          ? ({ error: "invalid_code", remaining } as const)
          : ({ error: "too_many_attempts" } as const);
      }
      return consume(flow.id, flow.email, flow.flow);
    },

    /** The link's flow, whether this browser asked for it, without changing anything. */
    async linkFlow(link: string) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(link)) return null;
      const flow = await db.externalSignInFlow.findUnique({
        where: { linkHash: tokenDigest(link) },
      });
      if (!flow || flow.consumedAt || flow.expiresAt <= new Date()) return null;
      return flow;
    },
    consume: (id: string, email: string, flow: string) => consume(id, email, flow),

    /**
     * After the email is proven: the person and a guest browser session for the chosen stay,
     * bounded by the app. Null for a Keyway member's address (they sign in as members).
     */
    async signIn(c: Context, email: string, route: GuestRoute, chosenStay: number) {
      if (await isMemberEmail(db, email)) return null;
      const stay = boundedStay(chosenStay, route.policy.maxSessionSeconds);
      const { value, person, session } = await db.$transaction(async (tx) => {
        const person = await tx.externalPerson.upsert({
          where: { email },
          create: { email, lastSeenAt: new Date() },
          update: { lastSeenAt: new Date() },
        });
        const created = await createPortalSession(
          tx,
          person.id,
          stay,
          c.req.header("user-agent") ?? null,
        );
        await tx.auditEvent.create({
          data: {
            action: "guest.sign_in",
            targetType: "app_route",
            targetId: route.id,
            outcome: "success",
            detail: { domain: email.slice(email.lastIndexOf("@") + 1), stay: stay.seconds },
          },
        });
        return { value: created.value, person, session: created.session };
      });
      setCookie(c, names.guest, value, cookieOptions(stay.persistent ? stay.seconds : undefined));
      deleteCookie(c, names.flow, cookieOptions());
      return { ...session, person };
    },

    /**
     * What happens for this guest and flow: in (a code for the agent), a name first, the
     * request screen, or no. `askName`: right after a code or link, when they have none yet.
     */
    async proceed(
      session: {
        id: string;
        personId: string;
        person: { email: string; displayName: string | null };
      },
      route: GuestRoute,
      flow: FlowPayload,
      askName: boolean,
    ): Promise<Next> {
      if (!route.enabled || !route.externalsEnabled) return { next: "denied" };
      const email = session.person.email;
      if (await isMemberEmail(db, email)) return { next: "member_email" };
      const result = await db.$transaction((tx) =>
        admit(tx, keys!, route, email, session.personId),
      );
      if (!result.admission.admitted || !result.grantId) {
        if (!route.policy.requestAccess) return { next: "denied" };
        const request = await db.externalAccessRequest.findUnique({
          where: { routeId_personId: { routeId: route.id, personId: session.personId } },
        });
        const status =
          request && request.expiresAt > new Date()
            ? request.status === "PENDING"
              ? "pending"
              : "declined"
            : "none";
        return { next: "request", status };
      }
      const name = session.person.displayName;
      if (
        !name &&
        (route.policy.nameMode === "REQUIRED" || (askName && route.policy.nameMode === "OPTIONAL"))
      )
        return { next: "name", required: route.policy.nameMode === "REQUIRED" };
      const code = await db.$transaction((tx) =>
        issueGuestCode(tx, {
          appId: route.appId,
          personId: session.personId,
          grantId: result.grantId!,
          portalSessionId: session.id,
          state: flow.state,
          returnUrl: flow.returnTo,
        }),
      );
      const callback = new URL("/_keyway/auth/callback", new URL(flow.returnTo).origin);
      callback.searchParams.set("code", code);
      return { next: "redirect", url: callback.href };
    },

    /** Ends the guest's browser session and every app session it started. */
    async signOut(c: Context) {
      const value = getCookie(c, names.guest);
      if (value) {
        const hash = tokenDigest(value);
        const session = await db.externalPortalSession.findUnique({ where: { tokenHash: hash } });
        if (session) {
          await db.$transaction([
            db.externalSession.deleteMany({ where: { portalSessionId: session.id } }),
            db.externalPortalSession.update({
              where: { id: session.id },
              data: { revokedAt: new Date() },
            }),
            db.auditEvent.create({
              data: {
                action: "guest.sign_out",
                targetType: "external_person",
                targetId: session.personId,
                outcome: "success",
              },
            }),
          ]);
        }
      }
      deleteCookie(c, names.guest, cookieOptions());
    },
  };

  /** Spends a flow (code or link): it cannot be used again, by either path. */
  async function consume(id: string, email: string, flow: string) {
    const spent = await db.externalSignInFlow.updateMany({
      where: { id, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    return spent.count === 1 ? ({ email, flow } as const) : ({ error: "code_expired" } as const);
  }
}

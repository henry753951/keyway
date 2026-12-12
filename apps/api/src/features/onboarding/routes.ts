import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { routeSuffixes } from "../app-routes/suffixes.ts";
import { nextOutcome, ONBOARDING_VERSION, onboardingView } from "./progress.ts";

const outcomeSchema = z.enum(["completed", "dismissed"]);
export const onboardingSchema = z
  .object({
    version: z.number().int().positive(),
    /** Offer the tour on sign-in: the current revision is neither finished nor closed. */
    show: z.boolean(),
    outcome: outcomeSchema.nullable(),
    github: z
      .object({
        organization: z.string(),
        /** Linking GitHub leads to an organization invitation (membership sync is on). */
        invites: z.boolean(),
      })
      .nullable(),
    /** Public (WAN) app routes live at `<name>.<suffix>`; null while routing is not set up. */
    appRouteSuffix: z.string().nullable(),
    /** Internal (LAN/VPN) routes; the same as appRouteSuffix when no separate one is set. */
    appRouteInternalSuffix: z.string().nullable(),
  })
  .openapi("Onboarding");
export const saveOnboardingSchema = z
  .object({ version: z.number().int().positive(), outcome: outcomeSchema })
  .strict()
  .openapi("SaveOnboarding");

/** The signed-in person's guided tour: whether to offer it, and the facts it states. */
export function registerOnboardingRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  const suffixes = routeSuffixes(config);
  const facts = {
    github: config.SYNC_GITHUB_ORG
      ? {
          organization: config.SYNC_GITHUB_ORG,
          // readConfig refuses membership sync without the GitHub App credentials.
          invites: config.SYNC_GITHUB_MEMBERSHIP_ENABLED,
        }
      : null,
    appRouteSuffix: suffixes?.wan ?? null,
    appRouteInternalSuffix: suffixes?.internal ?? null,
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/onboarding",
      responses: { 200: json(onboardingSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const progress = await db.onboardingProgress.findUnique({ where: { userId: auth.user.id } });
      return c.json({ ...onboardingView(progress), ...facts }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/onboarding",
      request: { body: json(saveOnboardingSchema) },
      responses: {
        200: json(onboardingSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { version, outcome } = c.req.valid("json");
      // An older or newer tab cannot record a revision this server does not show.
      if (version !== ONBOARDING_VERSION) return c.json({ error: "onboarding_version" }, 409);
      const wanted = outcome === "completed" ? "COMPLETED" : "DISMISSED";
      const progress = await db.$transaction(async (tx) => {
        // Lock the account first, even when two tabs save their very first result.
        const users = await tx.$queryRaw<
          { id: string }[]
        >`SELECT "id" FROM "User" WHERE "id" = ${auth.user.id}::uuid FOR UPDATE`;
        if (!users.length) return null;
        const previous = await tx.onboardingProgress.findUnique({
          where: { userId: auth.user.id },
        });
        // During rolling upgrades a newer server may already have saved a later tour.
        if (previous && previous.version > version) return previous;
        const next = nextOutcome(previous, wanted, version);
        return tx.onboardingProgress.upsert({
          where: { userId: auth.user.id },
          create: { userId: auth.user.id, version, outcome: next },
          update: { version, outcome: next },
        });
      });
      if (!progress) return c.json({ error: "unauthorized" }, 401);
      if (progress.version !== version) return c.json({ error: "onboarding_version" }, 409);
      return c.json({ ...onboardingView(progress), ...facts }, 200);
    },
  );
}

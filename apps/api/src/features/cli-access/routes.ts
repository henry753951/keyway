import { createRoute, z } from "@hono/zod-openapi";
import { json, type RouteContext } from "../../http/context.ts";
import { CLI_CLIENT_ID, portalResource } from "./client.ts";

const cliConfigSchema = z
  .object({
    issuer: z.url().nullable(),
    clientId: z.literal(CLI_CLIENT_ID),
    portalResource: z.url(),
    websiteResource: z.url().nullable(),
    websiteApiBase: z.url().nullable(),
  })
  .openapi("CliConfig");

/**
 * Everything the `keyway` CLI needs from just the Keyway URL; endpoints come from the
 * issuer's standard OpenID discovery document.
 */
export function registerCliConfigRoutes({ app, config }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/cli/config",
      description:
        "Public CLI bootstrap: OIDC issuer, the built-in client ID and the resource indicators to request.",
      responses: { 200: json(cliConfigSchema) },
    }),
    (c) => {
      const body: z.infer<typeof cliConfigSchema> = {
        // Verbatim: it must equal the discovery document's `issuer`.
        issuer: config.OIDC_ISSUER ?? null,
        clientId: CLI_CLIENT_ID,
        portalResource: portalResource(config),
        websiteResource: null,
        websiteApiBase: null,
      };
      return c.json(body, 200);
    },
  );
}

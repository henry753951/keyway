import { registerHostCheck } from "./host-check.ts";
import { registerPersonalPrefixRoutes } from "./personal-prefix-routes.ts";
import type { GuestService } from "../gateway-guests/service.ts";
import { registerExternalOwnerRoutes } from "../gateway-guests/owner-routes.ts";
import { isMemberEmail, previewGuest, revokeRouteGuestSessions } from "../gateway-guests/store.ts";
import type { RouteContext } from "../../http/context.ts";
import { registerLeaseRoutes } from "./lease-routes.ts";
import { registerAccessRoutes } from "./access-routes.ts";
import { registerAgentReportRoutes } from "./agent-report-routes.ts";
import { registerNetworkRoutes } from "./network-routes.ts";
import { registerProbeRoutes } from "./probe.ts";
import { registerRevisionRoutes } from "./revision-routes.ts";
import { createRouteChanges } from "./route-changes.ts";
import { registerRouteCrudRoutes } from "./route-crud-routes.ts";
import { routeGuards } from "./route-guards.ts";
import { registerServiceTokenRoutes } from "./service-token-routes.ts";
import { routeSuffixes } from "./suffixes.ts";

/**
 * Apps gateway: members manage routes of their own apps and admins manage all of them,
 * `<label>.<suffix>` routes to approved public/private IPs, with an on/off switch, access mode
 * (public, any account, roles), client allowlist and app listing. Every saved change compiles
 * a new signed configuration in its own transaction; the gateway agents follow it at once.
 *
 * Registration order is the order of the published OpenAPI document.
 */
export function registerAppRouteRoutes(
  context: RouteContext,
  guests: GuestService | null = null,
): void {
  const { db, config } = context;
  const suffixes = routeSuffixes(config);
  const changes = createRouteChanges(db, config, guests?.available ?? false);
  const { admin, manager, manageableRoute, actorOf, agentAllowed } = routeGuards(context);

  registerPersonalPrefixRoutes(context, changes);
  registerLeaseRoutes(context, { manager, manageableRoute });
  registerRouteCrudRoutes(context, { manager, manageableRoute, actorOf, changes, suffixes });
  registerHostCheck(context, admin);
  registerNetworkRoutes(context, { admin, suffixes });
  registerAgentReportRoutes(context, { agentAllowed });
  registerProbeRoutes(context, { manager, agentAllowed });
  registerRevisionRoutes(context, { manager, manageableRoute, changes, actorOf });
  registerServiceTokenRoutes(context, { manager, manageableRoute });
  registerAccessRoutes(context, {
    manager,
    manageableRoute,
    guestPreview: async (tx, route, email) =>
      (await isMemberEmail(tx, email))
        ? { admitted: false, reason: "member_email" }
        : previewGuest(
            tx,
            {
              id: route.id,
              externalPolicy: await tx.externalAccessPolicy.findUnique({
                where: { routeId: route.id },
                include: { patterns: true },
              }),
            },
            email,
          ),
    revokeGuestSessions: (routeId) => revokeRouteGuestSessions(db, routeId),
  });
  if (guests) registerExternalOwnerRoutes(context, { manager, manageableRoute, guests });
}

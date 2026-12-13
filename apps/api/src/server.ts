import { centralSessionBindings } from "./idp/oidc.ts";
import { createAccessTokenResolver } from "./features/cli-access/tokens.ts";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./lib/config.ts";
import { ChangeListener, GATEWAY_CHANNEL } from "./lib/change-listener.ts";
import { JOBS_CHANNEL, type JobCoordination } from "./lib/schedule.ts";
import { createDb } from "./lib/db.ts";
import { createOidcProvider, createOidcServer } from "./idp/oidc.ts";
import { createSamlServer } from "./idp/saml.ts";
import { startIconCleanup } from "./features/application-icons/storage.ts";
import { startNasSync } from "./features/nas/sync.ts";
import { startRetention } from "./features/retention/retention.ts";
import { startAnnouncementEmails } from "./features/announcements/email.ts";
import { startNotificationDelivery } from "./features/notifications/delivery.ts";
import { startAccessTokenExpiryNotices } from "./features/access-tokens/expiry-notices.ts";
import { startConfigReconcile } from "./features/app-routes/route-changes.ts";
import { startGatewayHousekeeping } from "./features/gateway/access-state.ts";
import { startDirectoryUsage } from "./features/app-directory/routes.ts";

const config = readConfig();
const db = createDb(config.DATABASE_URL);
const oidcProvider = config.OIDC_ISSUER ? createOidcProvider(config, db) : null;
// One LISTEN connection for the gateway watchers and the jobs. The background jobs take their
// advisory locks on this same session, so a replica that dies frees its jobs for the others.
const changes = new ChangeListener(config.DATABASE_URL, [GATEWAY_CHANNEL, JOBS_CHANNEL]);
changes.start();
// Shared jobs run on one replica at a time, and the ones with a topic wake on it from any replica.
const coordination: JobCoordination = { locks: changes, changes: changes.changes(JOBS_CHANNEL) };
const app = createApp({
  db,
  config,
  changes,
  ...(oidcProvider
    ? {
        resolveAccessToken: createAccessTokenResolver(
          oidcProvider,
          db,
          config,
          centralSessionBindings(config, db),
        ),
      }
    : {}),
});
const jobs = [
  startIconCleanup(db, config, coordination),
  startNasSync(db, config, coordination),
  startRetention(db, coordination),
  startNotificationDelivery(db, config, coordination),
  startAnnouncementEmails(db, config, coordination),
  startAccessTokenExpiryNotices(db, coordination),
  startGatewayHousekeeping(db, coordination),
  startConfigReconcile(db, config, coordination),
  // Per process: it writes what this replica collected in memory.
  startDirectoryUsage(db),
];
const api = serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, (info) => {
  process.stdout.write(`Keyway API listening on http://${config.HOST}:${info.port}\n`);
});

// The container runtime sends SIGTERM before stopping: stop taking requests and let a
// background pass (a NAS change mid-flight) finish, within the termination grace period.
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  api.close();
  // Within the 30s grace period; an interrupted NAS pass is resumed after its lease expires.
  const grace = new Promise((resolve) => setTimeout(resolve, 20_000).unref());
  await Promise.race([Promise.allSettled(jobs.map((job) => job?.stop())), grace]);
  await changes.stop();
  await db.$disconnect();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
if (oidcProvider) {
  createOidcServer(config, db, oidcProvider).listen(config.OIDC_PORT, config.HOST, () => {
    process.stdout.write(`OIDC provider listening on ${config.HOST}:${config.OIDC_PORT}\n`);
  });
}
if (config.SAML_ISSUER || config.OIDC_ISSUER) {
  createSamlServer({ ...config, SAML_ISSUER: config.SAML_ISSUER ?? config.OIDC_ISSUER }, db).listen(
    config.SAML_PORT,
    config.HOST,
    () => {
      process.stdout.write(`SAML IdP listening on ${config.HOST}:${config.SAML_PORT}\n`);
    },
  );
}

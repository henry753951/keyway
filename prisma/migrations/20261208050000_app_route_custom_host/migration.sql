-- An administrator may serve a route at an exact host (APP_ROUTE_CUSTOM_HOSTS) instead of
-- `<hostnameLabel>.<suffix>`. The column is nullable with no default, so existing rows stay as
-- they are and the column is added without rewriting the table. One route per host.
ALTER TABLE "AppRoute" ADD COLUMN "customHost" VARCHAR(253);

CREATE UNIQUE INDEX "AppRoute_customHost_key" ON "AppRoute"("customHost");

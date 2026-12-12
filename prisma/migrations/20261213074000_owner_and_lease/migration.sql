ALTER TABLE "Application" ADD COLUMN "ownerRoleId" UUID;
ALTER TABLE "Application" ADD CONSTRAINT "Application_ownerRoleId_fkey"
  FOREIGN KEY ("ownerRoleId") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Application_ownerRoleId_idx" ON "Application"("ownerRoleId");

-- An unassigned application remains administrator-only. No implicit hand-off.
ALTER TABLE "Application" ADD CONSTRAINT "Application_one_owner"
  CHECK (num_nonnulls("ownerId", "ownerRoleId") <= 1);

-- A new owner for either half of a route and its sign-in app is the owner of both. Only a
-- direct change propagates: the copy it makes (and a deleted owner's SET NULL, which reaches
-- both rows by itself) runs nested and stops here. Callers that change an owner lock both rows
-- first, in id order (apps/api admin/app-access.ts `lockAppOwnerPair`), so two hand-offs of one
-- pair cannot deadlock.
CREATE FUNCTION "application_owner_pair"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  UPDATE "Application" AS other
  SET "ownerId" = NEW."ownerId", "ownerRoleId" = NEW."ownerRoleId"
  FROM "AppRoute" AS route
  WHERE ((route."applicationId" = NEW."id" AND other."id" = route."ssoApplicationId")
      OR (route."ssoApplicationId" = NEW."id" AND other."id" = route."applicationId"))
    AND (other."ownerId" IS DISTINCT FROM NEW."ownerId"
      OR other."ownerRoleId" IS DISTINCT FROM NEW."ownerRoleId");
  RETURN NULL;
END $$;
CREATE TRIGGER "application_owner_pair"
  AFTER UPDATE OF "ownerId", "ownerRoleId" ON "Application"
  FOR EACH ROW
  WHEN (OLD."ownerId" IS DISTINCT FROM NEW."ownerId"
    OR OLD."ownerRoleId" IS DISTINCT FROM NEW."ownerRoleId")
  EXECUTE FUNCTION "application_owner_pair"();

-- Linking a sign-in app to a route needs both owners to be the same already. Linking never
-- transfers ownership; the app layer refuses a mismatch (`sso_owner_mismatch`) under lock, and
-- this trigger is the backstop for any other writer.
CREATE FUNCTION "app_route_sso_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  app_row "Application";
  sso_row "Application";
BEGIN
  SELECT * INTO app_row FROM "Application" WHERE "id" = NEW."applicationId";
  SELECT * INTO sso_row FROM "Application" WHERE "id" = NEW."ssoApplicationId";
  IF app_row."ownerId" IS DISTINCT FROM sso_row."ownerId"
    OR app_row."ownerRoleId" IS DISTINCT FROM sso_row."ownerRoleId" THEN
    RAISE EXCEPTION 'sso_owner_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "app_route_sso_owner"
  AFTER INSERT OR UPDATE OF "ssoApplicationId" ON "AppRoute"
  FOR EACH ROW
  WHEN (NEW."ssoApplicationId" IS NOT NULL)
  EXECUTE FUNCTION "app_route_sso_owner"();

CREATE TYPE "AppRouteLeaseKind" AS ENUM ('TEMPORARY', 'SERVICE');
ALTER TABLE "AppRoute" ADD COLUMN "leaseKind" "AppRouteLeaseKind",
 ADD COLUMN "leaseExpiresAt" TIMESTAMP(3), ADD COLUMN "lastSeenAt" TIMESTAMP(3),
 ADD COLUMN "leaseDevice" VARCHAR(120);
CREATE INDEX "AppRoute_leaseExpiresAt_idx" ON "AppRoute"("leaseExpiresAt");

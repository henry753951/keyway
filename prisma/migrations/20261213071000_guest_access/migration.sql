-- External visitors start disabled on every existing and new HTTP route.
ALTER TABLE "AppRoute" ADD COLUMN "externalsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AppRoute" DROP CONSTRAINT "AppRoute_sign_in_audience",
  ADD CONSTRAINT "AppRoute_sign_in_audience"
  CHECK ("accessMode" <> 'SIGN_IN' OR "membersEnabled" OR "externalsEnabled");

-- CreateEnum
CREATE TYPE "ExternalNameMode" AS ENUM ('OFF', 'OPTIONAL', 'REQUIRED');

-- CreateEnum
CREATE TYPE "PatternEffect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "GrantSource" AS ENUM ('LIST', 'PATTERN', 'REQUEST', 'INVITE');

-- CreateEnum
CREATE TYPE "GrantStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('PENDING', 'DECLINED');

-- AlterTable
ALTER TABLE "GatewayCode" ADD COLUMN     "grantId" UUID,
ADD COLUMN     "guestSessionId" UUID,
ADD COLUMN     "personId" UUID,
ALTER COLUMN "userId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ExternalAccessPolicy" (
    "routeId" UUID NOT NULL,
    "requestAccess" BOOLEAN NOT NULL DEFAULT false,
    "maxSessionSeconds" INTEGER NOT NULL DEFAULT 604800,
    "defaultSessionSeconds" INTEGER NOT NULL DEFAULT 86400,
    "nameMode" "ExternalNameMode" NOT NULL DEFAULT 'OPTIONAL',
    "welcomeText" VARCHAR(500),
    "contactEmail" VARCHAR(254),
    "defaultGrantDays" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalAccessPolicy_pkey" PRIMARY KEY ("routeId")
);

-- CreateTable
CREATE TABLE "ExternalEmailPattern" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "effect" "PatternEffect" NOT NULL,
    "pattern" VARCHAR(254) NOT NULL,
    "note" VARCHAR(120),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalEmailPattern_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalPerson" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "displayName" VARCHAR(80),
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalGrant" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "subject" VARCHAR(40) NOT NULL,
    "personId" UUID,
    "source" "GrantSource" NOT NULL,
    "status" "GrantStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3),
    "note" VARCHAR(500),
    "createdById" UUID,
    "revokedById" UUID,
    "revokedAt" TIMESTAMP(3),
    "lastSignInAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalAccessRequest" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "message" VARCHAR(500),
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalAccessRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalSignInFlow" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "codeHash" TEXT NOT NULL,
    "linkHash" TEXT NOT NULL,
    "browserHash" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalSignInFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalPortalSession" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "personId" UUID NOT NULL,
    "persistent" BOOLEAN NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "userAgent" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalPortalSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalSession" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "personId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "grantId" UUID NOT NULL,
    "portalSessionId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExternalEmailPattern_routeId_effect_pattern_key" ON "ExternalEmailPattern"("routeId", "effect", "pattern");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalPerson_email_key" ON "ExternalPerson"("email");

-- CreateIndex
CREATE INDEX "ExternalGrant_expiresAt_idx" ON "ExternalGrant"("expiresAt");

-- CreateIndex
CREATE INDEX "ExternalGrant_personId_idx" ON "ExternalGrant"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalGrant_routeId_email_key" ON "ExternalGrant"("routeId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalGrant_routeId_subject_key" ON "ExternalGrant"("routeId", "subject");

-- CreateIndex
CREATE INDEX "ExternalAccessRequest_expiresAt_idx" ON "ExternalAccessRequest"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalAccessRequest_routeId_personId_key" ON "ExternalAccessRequest"("routeId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalSignInFlow_linkHash_key" ON "ExternalSignInFlow"("linkHash");

-- CreateIndex
CREATE INDEX "ExternalSignInFlow_email_createdAt_idx" ON "ExternalSignInFlow"("email", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalSignInFlow_routeId_createdAt_idx" ON "ExternalSignInFlow"("routeId", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalSignInFlow_createdAt_idx" ON "ExternalSignInFlow"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalPortalSession_tokenHash_key" ON "ExternalPortalSession"("tokenHash");

-- CreateIndex
CREATE INDEX "ExternalPortalSession_personId_idx" ON "ExternalPortalSession"("personId");

-- CreateIndex
CREATE INDEX "ExternalPortalSession_expiresAt_idx" ON "ExternalPortalSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalSession_tokenHash_key" ON "ExternalSession"("tokenHash");

-- CreateIndex
CREATE INDEX "ExternalSession_expiresAt_idx" ON "ExternalSession"("expiresAt");

-- CreateIndex
CREATE INDEX "ExternalSession_routeId_idx" ON "ExternalSession"("routeId");

-- CreateIndex
CREATE INDEX "ExternalSession_grantId_idx" ON "ExternalSession"("grantId");

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "ExternalGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_guestSessionId_fkey" FOREIGN KEY ("guestSessionId") REFERENCES "ExternalPortalSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalAccessPolicy" ADD CONSTRAINT "ExternalAccessPolicy_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalEmailPattern" ADD CONSTRAINT "ExternalEmailPattern_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "ExternalAccessPolicy"("routeId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalGrant" ADD CONSTRAINT "ExternalGrant_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalGrant" ADD CONSTRAINT "ExternalGrant_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalAccessRequest" ADD CONSTRAINT "ExternalAccessRequest_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalAccessRequest" ADD CONSTRAINT "ExternalAccessRequest_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSignInFlow" ADD CONSTRAINT "ExternalSignInFlow_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalPortalSession" ADD CONSTRAINT "ExternalPortalSession_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "ExternalGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_portalSessionId_fkey" FOREIGN KEY ("portalSessionId") REFERENCES "ExternalPortalSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An exchange code belongs either to a member or to a complete external sign-in.
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_principal_check" CHECK (
  ("userId" IS NOT NULL AND "personId" IS NULL AND "grantId" IS NULL AND "guestSessionId" IS NULL)
  OR
  ("userId" IS NULL AND "sessionId" IS NULL AND "personId" IS NOT NULL AND "grantId" IS NOT NULL AND "guestSessionId" IS NOT NULL)
);

ALTER TABLE "GatewayAuthState" ADD COLUMN "guestsMark" UUID NOT NULL DEFAULT gen_random_uuid();
-- The trigger's arguments name the parts its table feeds; without arguments every part moves.
CREATE OR REPLACE FUNCTION "gateway_auth_bump"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  every boolean := TG_NARGS = 0;
BEGIN
  UPDATE "GatewayAuthState" SET
    "generation" = "generation" + 1,
    "sessionsMark" = CASE WHEN every OR 'sessions' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "sessionsMark" END,
    "guestsMark" = CASE WHEN every OR 'guests' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "guestsMark" END,
    "tokensMark" = CASE WHEN every OR 'tokens' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "tokensMark" END,
    "usersMark" = CASE WHEN every OR 'users' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "usersMark" END,
    "routesMark" = CASE WHEN every OR 'routes' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "routesMark" END,
    "keyMark" = CASE WHEN every OR 'key' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "keyMark" END
  WHERE "id" = 1;
  RETURN NULL;
END;
$$;

DROP TRIGGER "gateway_auth_route" ON "AppRoute";
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly", "externalsEnabled", "applicationId" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');

CREATE TRIGGER "gateway_auth_external_session" AFTER INSERT OR UPDATE OR DELETE ON "ExternalSession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');
CREATE TRIGGER "gateway_auth_external_grant" AFTER DELETE OR UPDATE OF "status", "expiresAt", "subject", "email", "routeId", "personId" ON "ExternalGrant"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');
CREATE TRIGGER "gateway_auth_external_person" AFTER DELETE OR UPDATE OF "email", "displayName" ON "ExternalPerson"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');
CREATE TRIGGER "gateway_auth_external_portal_session" AFTER DELETE OR UPDATE OF "revokedAt", "expiresAt" ON "ExternalPortalSession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');

ALTER TYPE "ApiScope" ADD VALUE 'GUESTS_WRITE';
CREATE TYPE "RuleAudience" AS ENUM ('ANY','MEMBERS','EXTERNALS');
ALTER TABLE "AppRouteRule" ADD COLUMN "audience" "RuleAudience" NOT NULL DEFAULT 'ANY';

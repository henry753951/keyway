-- Existing single-label routes keep their addresses. Prefixes are allocated on demand.
BEGIN;
CREATE TYPE "AppRouteZone" AS ENUM ('LAB', 'INFRA', 'MEMBER');
ALTER TABLE "AppRoute"
  ADD COLUMN "zone" "AppRouteZone" NOT NULL DEFAULT 'LAB',
  ADD COLUMN "namespace" VARCHAR(63) NOT NULL DEFAULT '',
  ADD CONSTRAINT "AppRoute_zone_namespace_check" CHECK (
    ("zone" = 'MEMBER' AND "namespace" <> '') OR ("zone" <> 'MEMBER' AND "namespace" = '')
  );
CREATE UNIQUE INDEX "AppRoute_zone_namespace_hostnameLabel_key"
  ON "AppRoute" ("zone", "namespace", "hostnameLabel");
DROP INDEX "AppRoute_hostnameLabel_key";
CREATE TABLE "PersonalPrefix" (
  "prefix" VARCHAR(63) NOT NULL,
  "userId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PersonalPrefix_pkey" PRIMARY KEY ("prefix"),
  CONSTRAINT "PersonalPrefix_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PersonalPrefix_userId_key" ON "PersonalPrefix"("userId");
COMMIT;

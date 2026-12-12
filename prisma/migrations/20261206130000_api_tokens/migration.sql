-- Personal API tokens: scoped Keyway API access for scripts (route access tokens stay AccessToken).
CREATE TYPE "ApiScope" AS ENUM ('PROFILE_READ', 'APPS_READ', 'APPS_WRITE', 'NOTIFICATIONS_READ', 'NOTIFICATIONS_WRITE', 'ANNOUNCEMENTS_READ', 'ANNOUNCEMENTS_WRITE');

CREATE TABLE "ApiToken" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "prefix" VARCHAR(16) NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "previousHash" TEXT,
    "previousValidUntil" TIMESTAMP(3),
    "scopes" "ApiScope"[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "lastUsedFrom" VARCHAR(64),
    "rotatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApiToken_tokenHash_key" ON "ApiToken"("tokenHash");
CREATE UNIQUE INDEX "ApiToken_previousHash_key" ON "ApiToken"("previousHash");
CREATE INDEX "ApiToken_userId_revokedAt_idx" ON "ApiToken"("userId", "revokedAt");
CREATE INDEX "ApiToken_expiresAt_idx" ON "ApiToken"("expiresAt");

ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Route changes a script made with an API token.
ALTER TYPE "RouteChangeSource" ADD VALUE 'API';

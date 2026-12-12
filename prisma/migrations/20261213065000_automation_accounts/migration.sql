-- Automation test accounts (2026-12-04): a dedicated account the CLI signs in as with a registered
-- Ed25519 key, for end-to-end tests without a Passkey. Only the public key is stored.
CREATE TYPE "UserKind" AS ENUM ('PERSON', 'AUTOMATION');
ALTER TABLE "User" ADD COLUMN "kind" "UserKind" NOT NULL DEFAULT 'PERSON';
ALTER TYPE "AuthMethod" ADD VALUE 'AUTOMATION_KEY';

CREATE TABLE "AutomationKey" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "keyId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "label" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "AutomationKey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AutomationKey_keyId_key" ON "AutomationKey"("keyId");
CREATE INDEX "AutomationKey_userId_revokedAt_idx" ON "AutomationKey"("userId", "revokedAt");
ALTER TABLE "AutomationKey" ADD CONSTRAINT "AutomationKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AutomationChallenge" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "keyId" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationChallenge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AutomationChallenge_expiresAt_idx" ON "AutomationChallenge"("expiresAt");
CREATE INDEX "AutomationChallenge_userId_createdAt_idx" ON "AutomationChallenge"("userId", "createdAt");
ALTER TABLE "AutomationChallenge" ADD CONSTRAINT "AutomationChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

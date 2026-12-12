CREATE TABLE "UserDeletionFollowUp" (
  "userId" UUID PRIMARY KEY,
  "username" TEXT NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nasUsername" TEXT,
  "nasUid" INTEGER,
  "nasDisabled" BOOLEAN NOT NULL DEFAULT false,
  "identities" JSONB NOT NULL,
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" UUID
);
CREATE INDEX "UserDeletionFollowUp_reviewedAt_deletedAt_idx" ON "UserDeletionFollowUp"("reviewedAt","deletedAt");

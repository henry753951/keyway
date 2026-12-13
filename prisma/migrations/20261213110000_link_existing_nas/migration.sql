ALTER TABLE "NasAccount" ADD COLUMN "linkedFingerprint" VARCHAR(64);
ALTER TABLE "NasAccount" ADD CONSTRAINT "linked_identity_required"
  CHECK ("linkedFingerprint" IS NULL OR ("linkedFingerprint" ~ '^[a-f0-9]{64}$' AND "nasUid" IS NOT NULL AND "nasUid" > 0));
CREATE UNIQUE INDEX "NasAccount_nasUid_key" ON "NasAccount" ("nasUid");

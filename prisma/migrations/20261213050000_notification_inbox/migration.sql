-- Existing hidden rows were excluded from the inbox at creation.
ALTER TABLE "Notification" ADD COLUMN "inbox" BOOLEAN NOT NULL DEFAULT true;
UPDATE "Notification" SET "inbox" = false WHERE "archivedAt" IS NOT NULL;

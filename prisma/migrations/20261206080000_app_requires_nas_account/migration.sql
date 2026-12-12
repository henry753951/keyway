-- "Needs a NAS account" is a property of the application, not a comparison with NAS_OIDC_CLIENT_ID.
ALTER TABLE "Application" ADD COLUMN "requiresNasAccount" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Application" SET "requiresNasAccount" = true WHERE "slug" = 'nas';

-- Cloudflare inventory is gone; GitHub is the only provider.
DELETE FROM "InventoryRun" WHERE "provider" = 'cloudflare';
DELETE FROM "InventorySource" WHERE "provider" = 'cloudflare';
ALTER TABLE "InventoryRun" DROP CONSTRAINT "InventoryRun_provider_fkey";
DROP INDEX "InventoryRun_one_active_source";
ALTER TYPE "InventoryProvider" RENAME TO "InventoryProvider_old";
CREATE TYPE "InventoryProvider" AS ENUM ('github');
ALTER TABLE "InventorySource" ALTER COLUMN "provider" TYPE "InventoryProvider" USING "provider"::text::"InventoryProvider";
ALTER TABLE "InventoryRun" ALTER COLUMN "provider" TYPE "InventoryProvider" USING "provider"::text::"InventoryProvider";
DROP TYPE "InventoryProvider_old";
ALTER TABLE "InventoryRun" ADD CONSTRAINT "InventoryRun_provider_fkey" FOREIGN KEY ("provider") REFERENCES "InventorySource"("provider") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "InventoryRun_one_active_source" ON "InventoryRun"("provider")
    WHERE "status" IN ('queued', 'running');

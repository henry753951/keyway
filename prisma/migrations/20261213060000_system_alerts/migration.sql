-- System alerts from Alertmanager (POST /api/v1/internal/alerts): the last state seen per
-- alert fingerprint, for once-per-transition notifications. Additive.
CREATE TYPE "SystemAlertStatus" AS ENUM ('FIRING', 'RESOLVED');

-- CreateTable
CREATE TABLE "SystemAlert" (
    "fingerprint" VARCHAR(64) NOT NULL,
    "status" "SystemAlertStatus" NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "alertname" VARCHAR(120) NOT NULL,
    "groupId" VARCHAR(32) NOT NULL,
    "severity" VARCHAR(16) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "summary" VARCHAR(600) NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemAlert_pkey" PRIMARY KEY ("fingerprint")
);

-- CreateIndex
CREATE INDEX "SystemAlert_status_updatedAt_idx" ON "SystemAlert"("status", "updatedAt");

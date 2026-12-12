CREATE TABLE "ProxyRouteDraft" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "hostnameLabel" TEXT NOT NULL,
    "suffix" TEXT NOT NULL,
    "upstreamKey" TEXT NOT NULL,
    "upstreamOrigin" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProxyRouteDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProxyRouteDraft_hostnameLabel_suffix_key" ON "ProxyRouteDraft"("hostnameLabel", "suffix");
CREATE INDEX "ProxyRouteDraft_updatedAt_idx" ON "ProxyRouteDraft"("updatedAt");

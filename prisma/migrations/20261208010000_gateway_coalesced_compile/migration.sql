-- Online (expand only): a new table. The previous release keeps compiling inside its own
-- transactions under the same advisory lock and never reads it.
SET LOCAL lock_timeout = '5s';

-- Changes the gateway configuration must include; the compiler stamps each with its version.
CREATE TABLE "GatewayConfigChange" (
    "id" BIGSERIAL NOT NULL,
    "compiledAt" TIMESTAMP(3),
    "version" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayConfigChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GatewayConfigChange_compiledAt_idx" ON "GatewayConfigChange"("compiledAt");

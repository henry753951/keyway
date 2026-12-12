-- Agents and the API share one access-state format; nothing negotiates it.
ALTER TABLE "GatewayAgentReport" DROP COLUMN "accessFormats";

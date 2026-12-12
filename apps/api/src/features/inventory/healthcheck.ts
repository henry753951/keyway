// Liveness probe for the inventory worker. It imports only node:fs, so the probe starts in well under a second;
// loading worker.ts would pull in Prisma and the sync jobs and miss the probe's timeout on a busy node.
import { stat } from "node:fs/promises";
import { heartbeat } from "./heartbeat.ts";

const age = await stat(heartbeat)
  .then((file) => Date.now() - file.mtimeMs)
  .catch(() => Infinity);
process.exit(age < 180_000 ? 0 : 1);

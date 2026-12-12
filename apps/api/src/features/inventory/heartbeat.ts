/** The file the inventory worker touches after each completed tick; the liveness probe reads its age. */
export const heartbeat = "/tmp/keyway-inventory-heartbeat";

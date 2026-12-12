import { createServer } from "node:http";
import { MAINTENANCE_PAGE } from "./maintenance-page.ts";

/**
 * Traefik's fallback service: the maintenance page for every request, and `/healthz` for the
 * applied configuration version.
 */
export function maintenanceServer(applied: () => { version: number } | null) {
  return createServer((request, response) => {
    const config = applied();
    if (request.url === "/healthz") {
      response.writeHead(config ? 200 : 503, { "content-type": "text/plain" });
      response.end(config ? `v${config.version}` : "no configuration");
      return;
    }
    response.writeHead(503, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "300",
    });
    response.end(MAINTENANCE_PAGE);
  });
}

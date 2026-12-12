import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type CliSession = components["schemas"]["CliSession"];
export const cliSessionsKey = ["account", "cli-sessions"] as const;
const path = "/me/cli-sessions";

export async function getCliSessions(signal?: AbortSignal) {
  return parseAs(schemas.CliSessionList)(await request(path, { signal })).items;
}

export async function revokeCliSession(id: CliSession["id"]) {
  parseAs(schemas.CliSessionRevoked)(
    await request(`${path}/${encodeURIComponent(id)}/revoke`, {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    }),
  );
}

export function cliSessionName(session: CliSession) {
  return session.deviceLabel?.trim() || "未命名的 CLI";
}

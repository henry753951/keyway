import type { AgentApi } from "./agent-api.ts";

/** Service-token use counted at the access check, sent to the API once a minute. */
export function usageLog(api: AgentApi) {
  const usage = new Map<string, { count: number; lastUsedAt: number }>();
  return {
    record(tokenId: string) {
      const entry = usage.get(tokenId) ?? { count: 0, lastUsedAt: 0 };
      entry.count += 1;
      entry.lastUsedAt = Date.now();
      usage.set(tokenId, entry);
    },
    async flush() {
      if (!usage.size) return;
      const items = [...usage].map(([tokenId, entry]) => ({
        tokenId,
        count: entry.count,
        lastUsedAt: new Date(entry.lastUsedAt).toISOString(),
      }));
      usage.clear();
      try {
        await fetch(`${api.base}/api/v1/gateway-agent/usage`, {
          method: "POST",
          headers: { ...api.headers, "content-type": "application/json" },
          body: JSON.stringify({ items }),
          signal: AbortSignal.any([api.signal, AbortSignal.timeout(10_000)]),
        });
      } catch {
        /* Usage is a convenience; a lost minute is acceptable. */
      }
    },
  };
}

export type UsageLog = ReturnType<typeof usageLog>;

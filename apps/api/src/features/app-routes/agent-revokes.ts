import type { AgentApi } from "./agent-api.ts";

/** Sign-outs the API has not acknowledged yet; sent in the background, retried. */
export function revokeQueue(api: AgentApi) {
  const queue = new Set<string>();
  let revoking = false;
  async function flush() {
    if (revoking || !queue.size) return;
    revoking = true;
    const hashes = [...queue].slice(0, 500);
    try {
      const reply = await fetch(`${api.base}/api/v1/gateway-agent/sessions/revoke`, {
        method: "POST",
        headers: { ...api.headers, "content-type": "application/json" },
        body: JSON.stringify({ hashes }),
        signal: AbortSignal.any([api.signal, AbortSignal.timeout(10_000)]),
      });
      if (reply.ok) for (const hash of hashes) queue.delete(hash);
    } catch {
      /* Retried on the next sign-out or tick; the tombstone keeps it out meanwhile. */
    } finally {
      revoking = false;
    }
  }
  return {
    add(hash: string) {
      queue.add(hash);
      void flush();
    },
    flush,
  };
}

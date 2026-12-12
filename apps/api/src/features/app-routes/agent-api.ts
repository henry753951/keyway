import type { AgentSettings } from "./agent-settings.ts";

/** How the agent reaches the API: its private address, the agent token, and the stop signal. */
export type AgentApi = { base: string; headers: { authorization: string }; signal: AbortSignal };

export function agentApi(settings: AgentSettings, signal: AbortSignal): AgentApi {
  return {
    base: settings.KEYWAY_INTERNAL_URL.replace(/\/$/, ""),
    headers: { authorization: `Bearer ${settings.GATEWAY_AGENT_TOKEN}` },
    signal,
  };
}

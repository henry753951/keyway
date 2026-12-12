import { queries, stateOf } from "./monitoring.ts";
import type { Prometheus } from "./prometheus.ts";
import { byLabel, minute } from "./series.ts";
import { probeTargets, type ProbeTarget } from "./targets.ts";

/**
 * Query only the current state for the member page. Return an allowlisted projection
 * rather than passing through labels, ids, hidden targets, history or incident details.
 * The caller must check the user's active session before using this reader.
 */
export async function readMemberStatus(
  prometheus: Prometheus,
  targets: readonly ProbeTarget[],
  now = Math.floor(Date.now() / 1000),
) {
  const visible = probeTargets
    .parse(targets)
    .flatMap(({ id, memberName }) => (memberName ? [{ id, name: memberName }] : []));
  if (!visible.length) return [];
  const states = byLabel(await prometheus.query(queries.up, minute(now)), "id");
  return visible.map(({ id, name }) => ({ name, state: stateOf(states.get(id)) }));
}

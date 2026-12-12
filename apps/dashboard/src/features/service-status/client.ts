import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type Monitoring = components["schemas"]["ServiceMonitoring"];
export type ServiceSummary = components["schemas"]["ServiceSummary"];
export type ServiceDetail = components["schemas"]["ServiceDetail"];

export type IncidentLog = components["schemas"]["IncidentLog"];
export type Range = ServiceDetail["range"];
export const ranges = ["24h", "7d", "30d"] as const satisfies readonly Range[];

export async function loadMonitoring(signal: AbortSignal): Promise<Monitoring> {
  return parseAs(schemas.ServiceMonitoring)(await request("/status/monitoring", { signal }));
}

export async function loadServiceDetail(
  id: string,
  range: Range,
  signal: AbortSignal,
): Promise<ServiceDetail> {
  return parseAs(schemas.ServiceDetail)(
    await request(`/status/monitoring/${encodeURIComponent(id)}?range=${range}`, { signal }),
  );
}

export async function loadIncidents(signal: AbortSignal): Promise<IncidentLog> {
  return parseAs(schemas.IncidentLog)(await request("/status/incidents", { signal }));
}

export type ActiveAlert = components["schemas"]["ActiveAlerts"]["items"][number];

export async function loadActiveAlerts(signal: AbortSignal): Promise<ActiveAlert[]> {
  return parseAs(schemas.ActiveAlerts)(await request("/admin/alerts/active", { signal })).items;
}

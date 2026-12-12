import { LayoutList, Timer, TriangleAlert } from "lucide-react";
import { ranges, type Range } from "./client";

export const serviceTabs = [
  { value: "overview", label: "概覽", icon: LayoutList },
  { value: "latency", label: "回應時間", icon: Timer },
  { value: "incidents", label: "中斷紀錄", icon: TriangleAlert },
] as const;

export type ServiceTab = (typeof serviceTabs)[number]["value"];
type Detail = { id: string; range: Range; tab: ServiceTab };
export type StatusView = Detail | "services" | "incidents";

export function parseView(_pathname: string, search = window.location.search): StatusView {
  const query = new URLSearchParams(search);
  const id = query.get("service");
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(id))
    return query.get("tab") === "incidents" ? "incidents" : "services";
  const range = ranges.find((value) => value === query.get("range")) ?? "24h";
  const tab = serviceTabs.find((item) => item.value === query.get("tab"))?.value ?? "overview";
  return { id, range, tab };
}

export function viewPath(view: StatusView) {
  if (view === "services") return "/status";
  if (view === "incidents") return "/status?tab=incidents";
  const query = new URLSearchParams({ service: view.id });
  if (view.range !== "24h") query.set("range", view.range);
  if (view.tab !== "overview") query.set("tab", view.tab);
  return "/status?" + query.toString();
}

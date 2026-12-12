import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import {
  probeUpstream,
  accessOf,
  effectiveHost,
  routeSuffixes,
  takenCustomHosts,
  updateAppRoute,
  type AppRoute,
  type AppRouteInput,
  type AppRoutesOverview,
} from "../client";
import { recordEdit } from "../lib/route-saves";
import type { RouteSection } from "../lib/sub-path";
import { widening, wideningText, type WideningReason } from "../lib/widening";
import { sectionMeta, toInput, type Draft } from "./route-fields";
import { routeErrorMessage } from "./shared";

export const draftOf = (route: AppRoute): Draft => ({
  name: route.name,
  hostnameLabel: route.hostnameLabel,
  zone: route.zone,
  namespace: route.namespace,
  customHost: route.customHost,
  ingress: route.ingress,
  upstream: route.upstream,
  enabled: route.enabled,
  access: accessOf(route.accessPolicy),
  accessRoles: route.accessRoles,
  allowlistText: route.sourceAllowlist.join("\n"),
  listed: route.listed,
  directoryRoles: route.directoryRoles,
  category: route.category,
});

/** Asked before saving: what the change opens up, or that the new upstream did not answer. */
type Pending =
  | { kind: "widening"; reasons: WideningReason[] }
  | { kind: "probe"; reason: string; reasons: WideningReason[] };

/**
 * One setting of one route, edited in a sheet over the route page. Saving applies it at once;
 * changes that widen who can reach the route are confirmed first, and a new upstream is tried
 * from the gateways (a failure warns but still lets you save).
 */
export function SectionSheet({
  data,
  route: currentRoute,
  section,
  open,
  onOpenChange,
  reload,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  section: RouteSection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reload: () => void;
}) {
  // Keep the original revision so background refresh cannot overwrite an in-progress edit.
  const [route] = useState(currentRoute);
  const meta = sectionMeta[section];
  const [draft, setDraft] = useState<Draft>(() => draftOf(route));
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const input = toInput(draft);
  // A custom host is sent only when it changes: members may not set one, and an unchanged
  // value must not look like a change to them.
  const patch = Object.fromEntries(
    meta.keys
      .filter((key) => key !== "zone" || input.zone !== route.zone)
      .filter((key) => key !== "customHost" || input.customHost !== route.customHost)
      .map((key) => [key, input[key]]),
  ) as Partial<AppRouteInput>;
  const original = toInput(draftOf(route));
  const changed = meta.keys.filter(
    (key) => JSON.stringify(input[key]) !== JSON.stringify(original[key]),
  );
  // The policy changes on the 存取 pages, never in these sheets.
  const unchanged = { access: route.accessPolicy, rules: route.rules };
  const reasons = widening({ ...original, ...unchanged }, { ...input, ...unchanged });
  const newHost = effectiveHost(
    { ...input, namespace: route.namespace, customHost: input.customHost ?? null },
    routeSuffixes(data),
  );

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await updateAppRoute(route.id, route.revision, patch);
      recordEdit(route.id, saved.receipt, route.revision);
      reload();
      onOpenChange(false);
    } catch (failure) {
      setError(routeErrorMessage(failure, "暫時無法儲存。"));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (changed.includes("upstream") && input.upstream) {
      setChecking(true);
      const probe = await probeUpstream(input.upstream);
      setChecking(false);
      if (probe.status === "failed")
        return setPending({ kind: "probe", reason: probe.reason ?? "無法連線", reasons });
    }
    if (reasons.length) return setPending({ kind: "widening", reasons });
    void save();
  }

  const { Fields } = meta;
  const lines = (pending?.reasons ?? []).map((reason) =>
    wideningText(reason, { before: route.hostname, after: newHost }),
  );
  return (
    <>
      <EditSheet
        open={open}
        onOpenChange={onOpenChange}
        title={meta.title}
        info={meta.info}
        submitLabel={checking ? "測試連線中…" : "儲存"}
        busy={busy || checking}
        disabled={changed.length === 0}
        error={error}
        onSubmit={() => void submit()}
      >
        <Fields
          draft={draft}
          set={set}
          suffixes={routeSuffixes(data)}
          roles={data.roles}
          networks={data.networks}
          allowAnyUpstream={data.allowAnyUpstream}
          wanConfigured={data.wanConfigured}
          wanAddress={data.wanAddress}
          hosts={{
            routeId: route.id,
            allowed: data.customHosts,
            taken: takenCustomHosts(data.routes, route.id),
          }}
          inset
        />
      </EditSheet>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(value) => !value && setPending(null)}
        destructive={pending?.kind === "widening"}
        busy={busy}
        title={
          pending?.kind === "probe"
            ? `目的服務沒有回應（${pending.reason}），仍要儲存？`
            : "這項變更會開放更多存取"
        }
        description={
          pending?.kind === "probe"
            ? ["服務開始監聽前，網址會回應錯誤。", ...lines].join(" ")
            : `${lines.join(" ")} 儲存後立即生效。`
        }
        confirmLabel={pending?.kind === "probe" ? "仍要儲存" : "儲存"}
        onConfirm={() => {
          const next = pending;
          setPending(null);
          // The upstream warning came first; what the change opens up is part of its text.
          if (next) void save();
        }}
      />
    </>
  );
}

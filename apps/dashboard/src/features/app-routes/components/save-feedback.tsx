import { CheckCircle2, Loader2, TriangleAlert, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { cn } from "@/lib/utils";
import { deleteAppRoute, revertAppRoute, type AppRoute, type GatewaySync } from "../client";
import { forgetSave, recordSave, UNDO_MS, useRouteSave, useTicker } from "../lib/route-saves";
import { receiptTarget, syncStatus } from "../lib/sync-status";
import { routeErrorMessage } from "./shared";

/**
 * Inline feedback after a save (it replaces the old 「已儲存」 toast): 「已生效」 once every
 * gateway holds the change (同步中… until then), with 「復原 (10)」 for ten seconds. It stays
 * while a gateway lags, then goes.
 */
export function SaveFeedback({
  route,
  sync,
  onDeleted,
  className,
}: {
  route: Pick<AppRoute, "id" | "hostname">;
  sync: GatewaySync;
  /** Undoing a new route deletes it; the page then has to leave. */
  onDeleted?: () => void;
  className?: string;
}) {
  const save = useRouteSave(route.id);
  const ticked = useTicker(save !== null);
  const [busy, setBusy] = useState(false);
  if (!save) return null;
  // The ticker may still hold a time from before this save.
  const now = Math.max(ticked, save.at);
  const status = syncStatus(sync, receiptTarget(save.receipt, save.at), route.id, now);
  const left = Math.ceil((save.at + UNDO_MS - now) / 1000);
  const canUndo = save.undo !== null && left > 0;
  if (!canUndo && status.state === "applied" && now - save.at > UNDO_MS) return null;

  async function undo() {
    if (!save?.undo || busy) return;
    setBusy(true);
    try {
      if (save.undo.kind === "delete") {
        await deleteAppRoute(route.id);
        forgetSave(route.id);
        toast.success(`已復原：${route.hostname} 已刪除`);
        onDeleted?.();
        return;
      }
      const reverted = await revertAppRoute(
        route.id,
        save.undo.toRevision,
        save.undo.expectedRevision,
      );
      recordSave({ routeId: route.id, receipt: reverted.receipt, label: "已復原", undo: null });
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "route_revision_conflict") {
        toast.error("已有其他變更，請到變更紀錄復原");
        forgetSave(route.id);
      } else toast.error(routeErrorMessage(failure, "暫時無法復原。"));
    } finally {
      setBusy(false);
    }
  }

  const Icon =
    status.state === "applied"
      ? CheckCircle2
      : status.state === "syncing"
        ? Loader2
        : TriangleAlert;
  return (
    <div
      className={cn(
        "flex min-h-11 items-center gap-2.5 text-sm",
        status.tone === "good" ? "text-success" : status.tone === "warn" ? "text-warning" : "",
        className,
      )}
    >
      <Icon
        className={cn("size-4 shrink-0", status.state === "syncing" && "animate-spin")}
        aria-hidden
      />
      <output aria-live="polite" className="min-w-0 flex-1">
        <span className="font-medium">
          {save.label} · {status.label}
        </span>
        {status.state !== "applied" && status.state !== "syncing" && (
          <span className="block text-[12px] opacity-90">{status.hint}</span>
        )}
      </output>
      {canUndo && (
        <button
          type="button"
          onClick={() => void undo()}
          disabled={busy}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 font-semibold text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none disabled:opacity-60"
        >
          <Undo2 className="size-4" aria-hidden />
          復原 ({left})
        </button>
      )}
    </div>
  );
}

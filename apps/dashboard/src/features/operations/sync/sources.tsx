import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { refreshInventory } from "@/api/client";
import type { SyncJob, SyncOverview } from "@/api/contract";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { isActive, shownTone, sourceHealth } from "./model";

/**
 * One source in one quiet line: target and mode, health, last and next sync, and a refresh
 * button whose result (queued, cooldown, error) reads inline below.
 */
export function SourceLine({
  source,
  overview,
  now,
  onQueued,
}: {
  source: SyncOverview["sources"][number];
  overview: SyncOverview;
  now: number;
  onQueued: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const health = sourceHealth(source, overview.jobs, overview.intervalMinutes, now);
  const running = overview.jobs.some(
    (job: SyncJob) => job.provider === source.provider && isActive(job) && !job.errorCode,
  );
  const name = "GitHub";
  async function refresh() {
    setSending(true);
    setMessage(null);
    try {
      await refreshInventory(source.provider);
      setMessage({ text: "已排入更新，完成後會自動顯示。", error: false });
      onQueued();
    } catch (error) {
      setMessage({ text: errorMessage(error, "無法開始更新，請稍後再試。"), error: true });
    } finally {
      setSending(false);
    }
  }
  const mode = source.mode === "membership" ? "同步成員資格" : "唯讀";
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
          <StatusText label={health.label} tone={shownTone(health.tone)} />
          <span className="min-w-0 truncate">
            {source.target ?? "尚未指定帳號"} · {mode}
          </span>
        </p>
        {health.timing.length > 0 && (
          <p className="mt-0.5 text-[13px] text-muted-foreground">{health.timing.join(" · ")}</p>
        )}
        {health.problem && (
          <p
            className={cn(
              "mt-1 text-[13px] text-pretty",
              health.tone === "bad" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {health.problem}
          </p>
        )}
        <output
          className={cn(
            "block text-[13px] text-pretty empty:hidden",
            message?.error ? "mt-1 text-destructive" : "mt-1 text-muted-foreground",
          )}
        >
          {message?.text}
        </output>
      </div>
      {source.configured && (
        <Button
          variant="ghost"
          size="icon"
          className="-mt-2 -mr-2 rounded-full text-muted-foreground hover:text-foreground"
          disabled={sending || running}
          aria-label={`從 ${name} 更新`}
          title={`從 ${name} 更新`}
          onClick={() => void refresh()}
        >
          <RefreshCw
            className={cn(
              "size-4",
              (sending || running) && "animate-spin motion-reduce:animate-none",
            )}
            aria-hidden
          />
        </Button>
      )}
    </div>
  );
}

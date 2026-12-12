import type { SyncJob } from "@/api/contract";
import { ListToolbar } from "@/components/list-toolbar";
import { StatusText } from "@/components/status-text";
import { formatShortDate } from "@/lib/format-date";
import { describeFailure, filterJobs, shownTone, type SyncQuery, type SyncTone } from "./model";

const row =
  "relative flex items-start justify-between gap-3 px-4 py-3 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 sm:px-0 sm:before:inset-x-0 first:before:hidden";
const empty = "py-10 text-center text-sm text-muted-foreground";

const jobStates: Record<SyncJob["status"], [string, SyncTone]> = {
  queued: ["排隊中", "pending"],
  running: ["執行中", "pending"],
  succeeded: ["完成", "good"],
  failed: ["失敗", "bad"],
};

/** Recent runs of every source, newest first. */
export function SyncHistory({
  jobs,
  query,
  onQuery,
}: {
  jobs: SyncJob[];
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  if (jobs.length === 0) return <p className={empty}>更新來源後，工作紀錄會列在這裡。</p>;
  const shown = filterJobs(jobs, query);
  const failed = jobs.filter((job) => job.status === "failed").length;
  return (
    <>
      <ListToolbar
        filters={[
          {
            label: "結果",
            value: query.status,
            onChange: (status) => onQuery({ status }),
            options: [
              { value: "all", label: "所有結果" },
              { value: "failed", label: failed ? `失敗 ${failed}` : "失敗" },
              { value: "active", label: "進行中" },
              { value: "succeeded", label: "完成" },
            ],
          },
        ]}
      />
      {shown.length === 0 && <p className={empty}>沒有符合的工作。</p>}
      <ul aria-label="同步工作紀錄" className="-mx-4 sm:mx-0">
        {shown.map((job) => {
          const [label, tone] = jobStates[job.status];
          return (
            <li key={job.id} className={row}>
              <span className="min-w-0">
                <span className="block text-[15px]">
                  GitHub
                  <span className="text-muted-foreground"> · {formatShortDate(job.updatedAt)}</span>
                </span>
                {(job.errorCode || job.summary) && (
                  <span className="block text-[12.5px] text-pretty text-muted-foreground">
                    {job.errorCode ? describeFailure(job.errorCode) : job.summary}
                  </span>
                )}
              </span>
              <StatusText label={label} tone={shownTone(tone)} />
            </li>
          );
        })}
      </ul>
    </>
  );
}

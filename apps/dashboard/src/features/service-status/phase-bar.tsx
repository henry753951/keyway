import type { ServiceDetail } from "./client";
import { latencyText } from "./model";

type Phase = keyof ServiceDetail["phasesMs"];

/** Blackbox's phases in request order, with a quiet tone each; the server's own two are ink. */
const phases: readonly { key: Phase; label: string; tone: string }[] = [
  { key: "resolve", label: "DNS", tone: "bg-foreground/15" },
  { key: "connect", label: "連線", tone: "bg-foreground/25" },
  { key: "tls", label: "TLS", tone: "bg-foreground/35" },
  { key: "processing", label: "回應", tone: "bg-primary" },
  { key: "transfer", label: "傳輸", tone: "bg-ring" },
];

/**
 * Where one probe's time goes, averaged over the period: DNS, 連線, TLS (paid again on every
 * probe) and the server's own 回應 + 傳輸, as one stacked bar with a legend.
 */
export function PhaseBar({ values }: { values: ServiceDetail["phasesMs"] }) {
  const total = phases.reduce((sum, phase) => sum + (values[phase.key] ?? 0), 0);
  if (total <= 0)
    return <p className="text-[13px] text-muted-foreground">這段期間沒有各階段的資料。</p>;
  return (
    <figure>
      <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-muted">
        {phases.map((phase) => {
          const value = values[phase.key] ?? 0;
          return value > 0 ? (
            <span
              key={phase.key}
              className={`${phase.tone} h-full border-r-2 border-background last:border-r-0`}
              style={{ width: `${(value / total) * 100}%` }}
            />
          ) : null;
        })}
      </div>
      <figcaption>
        <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-muted-foreground">
          {phases.map((phase) => (
            <li key={phase.key} className="inline-flex items-center gap-1.5">
              <span aria-hidden className={`size-2 rounded-full ${phase.tone}`} />
              {phase.label}
              <span className="font-medium text-foreground tabular-nums">
                {latencyText(values[phase.key])}
              </span>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

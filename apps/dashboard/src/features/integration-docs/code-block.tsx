import { useId, type ReactNode } from "react";
import { Segmented, segmentedPanelId, segmentedTabId } from "@/components/segmented";
import { CopyButton } from "@/features/nas/copy-button";
import { cn } from "@/lib/utils";

/** A dark code surface with a copy button; the code keeps its own line breaks. */
export function CodeBlock({
  code,
  label,
  caption,
  className,
}: {
  code: string;
  /** What is copied, for the button's accessible name (e.g. "Node.js 範例"). */
  label: string;
  caption?: ReactNode;
  className?: string;
}) {
  return (
    <figure className={cn("relative my-4 overflow-hidden rounded-2xl bg-[#1b1f27]", className)}>
      {caption && (
        <figcaption className="px-4 pt-3 text-[12px] text-[#f5f6f8]/60 sm:px-5">
          {caption}
        </figcaption>
      )}
      <CopyButton
        value={code}
        label={label}
        className="absolute top-1.5 right-1.5 text-[#f5f6f8]/70 hover:bg-white/10 hover:text-[#f5f6f8]"
      />
      <pre className="overflow-x-auto px-4 py-3.5 pr-14 font-mono text-[12.5px] leading-relaxed text-[#eef0f3] sm:px-5">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

export type CodeSample = { value: string; label: string; code: string; note?: ReactNode };

/** The same example in several languages; the chosen language is remembered for the page. */
export function CodeTabs({
  samples,
  value,
  onChange,
}: {
  samples: readonly CodeSample[];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const current = samples.find((sample) => sample.value === value) ?? samples[0]!;
  return (
    <div className="my-4">
      <Segmented
        kind="tabs"
        id={id}
        label="程式語言"
        value={current.value}
        options={samples.map((sample) => ({ value: sample.value, label: sample.label }))}
        onChange={onChange}
      />
      <div
        role="tabpanel"
        id={segmentedPanelId(id, current.value)}
        aria-labelledby={segmentedTabId(id, current.value)}
      >
        {current.note && <p className="mt-3 text-[13px] text-muted-foreground">{current.note}</p>}
        <CodeBlock code={current.code} label={`${current.label} 範例`} className="mt-3" />
      </div>
    </div>
  );
}

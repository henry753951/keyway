import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/** A round copy button; a check confirms for a moment. */
export function CopyButton({
  value,
  label,
  disabled,
  className,
}: {
  value: string;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? `已複製${label}` : `複製${label}`}
      disabled={disabled}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          toast.error("無法存取剪貼簿，請手動複製。");
        }
      }}
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-40",
        copied ? "text-success" : "text-muted-foreground",
        className,
      )}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
    </button>
  );
}

/** A labelled value with its copy button, as one row of a list. */
export function CopyLine({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex min-h-14 items-center gap-3 px-4 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-muted-foreground">{label}</span>
        <code className="block font-mono text-[13px] break-all whitespace-pre-wrap">{value}</code>
      </span>
      <CopyButton value={value} label={label} />
    </li>
  );
}

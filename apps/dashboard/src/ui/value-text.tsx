import { Check, Copy } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Popover, PopoverAnchor, PopoverContent } from "./popover.js";
import { cn } from "./lib/utils.js";
import { hasSelectionIn, resolveTruncate, splitMiddle, type TruncateMode } from "./lib/truncate.js";

export { isIdentifier, splitMiddle, type TruncateMode } from "./lib/truncate.js";

function textOf(value: ReactNode): string | undefined {
  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
}

/** Whether the element (or its cut head) is narrower than its text right now. */
function isClipped(element: HTMLElement): boolean {
  return [element, ...element.querySelectorAll<HTMLElement>("[data-clip]")].some(
    (node) => node.scrollWidth > node.clientWidth + 1,
  );
}

/**
 * A value on one line (DESIGN.md §4.8): cut at the end (text) or in the middle (identifiers),
 * never wrapped and never broken mid-token. It is data, so it is selectable, and selecting a
 * cut value copies all of it (the ellipsis is only drawn). The whole value is always reachable:
 * the hover title on desktop and, where the value is not inside a link or button (`reveal`), a
 * tap on a cut value opens it in full with 複製.
 */
export function ValueText({
  children,
  truncate = "auto",
  mono = false,
  reveal = true,
  label,
  className,
}: {
  children: ReactNode;
  truncate?: TruncateMode;
  mono?: boolean;
  /** A tap on the cut value shows it in full. Off inside a link or button (the row acts). */
  reveal?: boolean;
  /** What the value is (「CPU 型號」), for the full view's title. */
  label?: string;
  className?: string;
}) {
  const text = textOf(children);
  const mode = resolveTruncate(truncate, text, mono);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const split = mode === "middle" && text !== undefined ? splitMiddle(text) : null;
  const body =
    split && split.tail ? (
      <>
        <span data-clip className="min-w-0 truncate">
          {split.head}
        </span>
        <span className="shrink-0">{split.tail}</span>
      </>
    ) : (
      <span data-clip className="min-w-0 truncate">
        {children}
      </span>
    );

  const value = (
    // Not a control: the text is already read in full by screen readers; the tap is a pointer
    // convenience for a value the screen cut.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <span
      data-selectable
      data-value
      title={text}
      onClick={
        reveal
          ? (event) => {
              const element = event.currentTarget;
              if (hasSelectionIn(element) || !isClipped(element)) return;
              setFull(text ?? element.textContent ?? "");
              setOpen(true);
            }
          : undefined
      }
      className={cn(
        "inline-flex max-w-full min-w-0 whitespace-nowrap",
        mono && "font-mono text-[13px]",
        className,
      )}
    >
      {body}
    </span>
  );
  if (!reveal) return value;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>{value}</PopoverAnchor>
      <PopoverContent className="grid w-80 max-w-[calc(100vw-24px)] gap-3">
        {label && <p className="text-[13px] font-medium text-muted-foreground">{label}</p>}
        <p
          data-selectable
          className={cn(
            "max-h-48 overflow-y-auto text-[15px] [overflow-wrap:anywhere]",
            mono && "font-mono text-[13px]",
          )}
        >
          {full}
        </p>
        <button
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(full).then(
              () => setCopied(true),
              () => toast.error("無法複製，請選取文字。"),
            )
          }
          className="-ml-2 inline-flex min-h-10 items-center gap-1.5 justify-self-start rounded-full px-2.5 text-[15px] text-link transition-colors hover:bg-muted focus-inset focus-visible:bg-muted"
        >
          {copied ? (
            <Check className="size-4" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
          {copied ? "已複製" : "複製"}
        </button>
      </PopoverContent>
    </Popover>
  );
}

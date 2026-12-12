import { X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { AppLink } from "./navigation/link.js";
import { cn } from "./lib/utils.js";

export type CalloutTone = "bad" | "warn" | "info" | "brand";

const toneTile: Record<CalloutTone, string> = {
  bad: "bg-destructive/12 text-destructive",
  warn: "bg-warning/14 text-warning",
  info: "bg-primary/12 text-primary",
  brand: "",
};

/**
 * Something that waits on the person, as one inset card in the content column (2026-12-06): an
 * icon, a title (what to do), one line (why), the whole card opening where it is done. Dismissing
 * is a quiet ✕ in the top-right corner, apart from the card's tap target. No chevron: the
 * title is the action.
 */
export function Callout({
  icon,
  tone = "info",
  title,
  detail,
  href,
  onOpen,
  dismissLabel,
  onDismiss,
}: {
  /** A Lucide icon element, or an image for the `brand` tone. */
  icon: ReactNode;
  tone?: CalloutTone;
  title: string;
  detail: string;
  /** Where it is done; or `onOpen` for something opened in place. */
  href?: string;
  onOpen?: () => void;
  /** The ✕'s accessible name, e.g. 「略過：新增 Passkey」. */
  dismissLabel: string;
  onDismiss: () => void;
}) {
  const body = (
    <>
      <span
        aria-hidden
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-xl [&_svg]:size-5",
          toneTile[tone],
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] leading-snug font-semibold break-keep wrap-anywhere">
          {title}
        </span>
        <span className="mt-0.5 block text-[14px] leading-snug text-muted-foreground">
          {detail}
        </span>
      </span>
    </>
  );
  const target =
    "flex min-h-[4.5rem] w-full items-center gap-3 rounded-2xl py-3.5 pr-12 pl-4 text-left transition-colors hover:bg-muted/40 active:bg-muted/60 focus-inset";
  return (
    <li className="relative rounded-2xl bg-card motion-safe:animate-in motion-safe:fade-in-0">
      {href ? (
        <AppLink href={href} className={target}>
          {body}
        </AppLink>
      ) : (
        <button type="button" onClick={onOpen} className={target}>
          {body}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label={dismissLabel}
        className="absolute top-1.5 right-1.5 grid size-9 place-items-center rounded-full text-muted-foreground/70 hover:bg-muted hover:text-foreground focus-inset"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </li>
  );
}

/**
 * Callouts above a page's list: at most `limit` at once, the rest behind 「還有 N 項」. Nothing
 * when there is nothing to do. Aligned with the content column on every width.
 */
export function CalloutStack({
  label,
  limit = 2,
  children,
}: {
  label: string;
  limit?: number;
  children: ReactNode[];
}) {
  const [all, setAll] = useState(false);
  const items = children.filter(Boolean);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, limit);
  const more = items.length - shown.length;
  return (
    <section aria-label={label} className="mb-4">
      <ul className="grid gap-2">{shown}</ul>
      {more > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-1 inline-flex h-10 items-center rounded-full px-3 text-[15px] text-primary hover:bg-muted focus-inset"
        >
          還有 {more} 項
        </button>
      )}
    </section>
  );
}

import { ChevronRight, type LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import type { MouseEvent } from "react";
import { cn } from "@/lib/utils";

export type ChipTone = "good" | "warn" | "bad" | "info" | "neutral";
export type ResourceChip = { label: string; tone?: ChipTone };
export type ResourceItem = {
  href: string;
  icon: LucideIcon;
  title: string;
  /** The thing's address (hostname, email, account name): shown in full, never cut. */
  address?: string;
  /** Short facts after the address, e.g. "→ 10.0.50.20:8888". */
  detail?: string;
  chips?: ResourceChip[];
  /** Greyed when switched off. */
  muted?: boolean;
  /** Colours of the icon tile (text and background classes) instead of the default. */
  accent?: string;
  /** What kind of thing this is, as quiet coloured text next to the title (e.g. 路由). */
  tag?: { label: string; className: string };
};

const chipTone: Record<ChipTone, string> = {
  good: "bg-success-soft text-success",
  warn: "bg-warning-soft text-warning",
  bad: "bg-destructive/10 text-destructive",
  info: "bg-accent text-accent-foreground",
  neutral: "bg-muted text-muted-foreground",
};

/** An address that may wrap only after its separators: `notebook.` / `apps.` / `example.com`. */
export function Breakable({ text }: { text: string }) {
  const parts = text.split(/(?<=[.:@/])/);
  return (
    <>
      {parts.map((part, index) => (
        <span key={index}>
          {part}
          {index < parts.length - 1 && <wbr />}
        </span>
      ))}
    </>
  );
}

export function Chip({ label, tone = "neutral" }: ResourceChip) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap",
        chipTone[tone],
      )}
    >
      {label}
    </span>
  );
}

/**
 * A list of things one manages (routes, accounts, tokens): name, full address and state
 * chips, each opening its own page. Unlike a settings list, the address is the point.
 */
export function ResourceList({
  items,
  onOpen,
  label,
}: {
  items: ResourceItem[];
  onOpen: (href: string) => void;
  label: string;
}) {
  const reduced = useReducedMotion();
  function open(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    onOpen(href);
  }
  return (
    <ul aria-label={label} className="grid gap-2.5">
      {items.map((item, index) => {
        const Icon = item.icon;
        return (
          <m.li
            key={item.href}
            initial={reduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, delay: index * 0.04, ease: [0.22, 1, 0.36, 1] }}
          >
            <a
              href={item.href}
              onClick={(event) => open(event, item.href)}
              className={cn(
                "group flex items-start gap-3.5 rounded-2xl bg-card px-4 py-4 shadow-[0_1px_0_rgb(0_0_0/0.04)] ring-1 ring-border/70 transition-[box-shadow,transform] hover:shadow-md hover:ring-border focus-inset active:scale-[0.995]",
                item.muted && "bg-card/60",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl",
                  item.muted
                    ? "bg-muted text-muted-foreground"
                    : (item.accent ?? "bg-primary/10 text-primary"),
                )}
              >
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    "block text-[16px] font-semibold",
                    item.muted && "text-muted-foreground",
                  )}
                >
                  {item.title}
                  {item.tag && (
                    <span
                      className={cn(
                        "ml-2 align-[1px] text-[12px] font-medium whitespace-nowrap",
                        item.tag.className,
                      )}
                    >
                      {item.tag.label}
                    </span>
                  )}
                </span>
                {item.address && (
                  <span className="mt-0.5 block font-mono text-[13px] [overflow-wrap:anywhere] text-foreground/80">
                    <Breakable text={item.address} />
                  </span>
                )}
                {item.detail && (
                  <span className="mt-0.5 block font-mono text-[12px] [overflow-wrap:anywhere] text-muted-foreground">
                    <Breakable text={item.detail} />
                  </span>
                )}
                {item.chips && item.chips.length > 0 && (
                  <span className="mt-2.5 flex flex-wrap gap-1.5">
                    {item.chips.map((chip) => (
                      <Chip key={chip.label} {...chip} />
                    ))}
                  </span>
                )}
              </span>
              <ChevronRight
                className="mt-3 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </a>
          </m.li>
        );
      })}
    </ul>
  );
}

/** A row that opens a sub-page, for use inside an existing card or list (no frame of its own). */
export function LinkRow({
  href,
  icon: Icon,
  title,
  summary,
  mono,
  onOpen,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  summary?: string;
  mono?: boolean;
  onOpen: () => void;
}) {
  return (
    <a
      href={href}

      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        onOpen();
      }}
      className="group flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{title}</span>
        {summary && (
          <span
            className={cn(
              "block truncate text-muted-foreground",
              mono ? "font-mono text-[12px]" : "text-[13px]",
            )}
          >
            {summary}
          </span>
        )}
      </span>
      <ChevronRight
        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        aria-hidden
      />
    </a>
  );
}

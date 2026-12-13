import { ChevronRight } from "lucide-react";
import type { MouseEvent } from "react";
import { tourAnchors } from "@/features/tours/catalog";
import { cn } from "@/lib/utils";
import { AppKindPicture } from "./app-kind-picture";
import { picker } from "./app-kinds";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

const choices: NewKind[] = ["bookmark", "sso", "route"];

/**
 * 新增應用's first step: the three kinds, one calm picture, one line and two points each. What
 * the kinds mean beyond that is behind the dialog's ⓘ and in 說明.
 */
export function NewItemChooser({
  hrefOf,
  pick,
  routeBlocked,
}: {
  hrefOf: (kind: NewKind) => string;
  pick: (kind: NewKind) => void;
  /** Why a 自架服務 cannot be added yet (no domain or no networks), or null. */
  routeBlocked: string | null;
}) {
  function open(event: MouseEvent<HTMLAnchorElement>, kind: NewKind) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    pick(kind);
  }
  return (
    <ul data-tour={tourAnchors.appKind} aria-label="要新增什麼" className="grid gap-2.5">
      {choices.map((kind) => {
        const meta = kindMeta[kind];
        const { short, points } = picker[kind];
        const blocked = kind === "route" ? routeBlocked : null;
        const body = (
          <>
            <AppKindPicture kind={kind} />
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold">{meta.label}</span>
              <span className="block text-[13px] text-muted-foreground">{blocked ?? short}</span>
              {!blocked && (
                <span className="mt-1.5 block text-[13px] leading-relaxed text-muted-foreground">
                  {points.map((point) => (
                    <span key={point} className="block">
                      {point}
                    </span>
                  ))}
                </span>
              )}
            </span>
          </>
        );
        return (
          <li key={kind}>
            {blocked ? (
              <div
                aria-disabled
                className="flex min-h-18 items-center gap-3.5 group-surface bg-card/60 px-4 py-3.5 text-muted-foreground"
              >
                <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-muted text-muted-foreground [&_svg]:size-6">
                  <meta.icon aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-semibold">{meta.label}</span>
                  <span className="block text-[13px]">{blocked}</span>
                </span>
              </div>
            ) : (
              <a
                href={hrefOf(kind)}
                onClick={(event) => open(event, kind)}
                className="group flex min-h-18 items-center gap-3.5 group-surface bg-card px-4 py-3.5 transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {body}
                <ChevronRight
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5",
                  )}
                  aria-hidden
                />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

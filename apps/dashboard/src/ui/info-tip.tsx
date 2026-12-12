import { Info } from "lucide-react";
import { Popover } from "radix-ui";
import type { ReactNode } from "react";

/**
 * The ⓘ after a label. Feature pages never place it by hand: they pass `info` to PageHeader,
 * Section, a row or TabIntro, which put it here (docs/UI-PATTERNS.md §6). A test fails when a
 * feature file imports this module.
 *
 * Geometry, whatever the label's size:
 * - the icon is sized from the label's font (`em`), at least 14 px;
 * - its circle sits max(4 px, 0.2em) after the label's last character: 4 px beside body text,
 *   6 px beside a large title (CJK glyphs fill their box, so less reads as touching; the
 *   icon's own margin is 1/12 of its size);
 * - its centre sits 0.36em above the label's baseline, where both the CJK glyphs' centre
 *   (PingFang: 0.36em) and the Latin capitals' (SF: 0.35em) are. The box is an empty inline
 *   block, so its baseline is its bottom edge and `vertical-align` raises it by a length from
 *   the label's own baseline: no x-height (`middle`), line box or line height takes part, so
 *   a large title, a loose line or a taller neighbour does not move it (2026-12-07: the old
 *   `middle` + 1lh box + nudge sat 1–2 px high beside 17 px titles and in flex parents);
 * - the tap target grows invisibly to 44 px.
 *
 * It must be rendered inline, in the same element (line box) as the label's text, so `em` and
 * the baseline are the label's: never as a flex item. A WORD JOINER keeps it from wrapping
 * onto a line of its own.
 */
export function InfoTip({
  label,
  children,
}: {
  /** What the explanation is about, for screen readers ("關於…"). */
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      {"⁠"}
      <span
        className="relative ml-[calc(max(4px,0.2em)_-_max(14px,0.64em)/12)] inline-block size-[max(14px,0.64em)] align-[calc(0.36em_-_max(14px,0.64em)/2)]"
        data-info-tip=""
      >
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              aria-label={`關於${label}`}
              className="absolute inset-0 grid place-items-center rounded-full text-muted-foreground transition-colors before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 before:content-[''] hover:text-foreground focus-visible:bg-link focus-visible:text-background focus-visible:outline-none data-[state=open]:text-foreground"
            >
              <Info className="size-full" strokeWidth={2.2} aria-hidden />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="start"
              sideOffset={6}
              collisionPadding={12}
              className="z-50 max-w-[min(18rem,calc(100vw-1.5rem))] rounded-xl bg-foreground px-3.5 py-2.5 text-[13px] leading-relaxed font-normal tracking-normal text-background shadow-lg outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
            >
              {children}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </span>
    </>
  );
}

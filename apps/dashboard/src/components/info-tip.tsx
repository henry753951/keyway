import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * A quiet ⓘ that keeps explanations out of the way until asked for. A popover (not a hover
 * tooltip), so it opens by tap on phones and by click or keyboard elsewhere.
 *
 * Placement (docs/UI-PATTERNS.md §6): put it straight after a visible label's text (a title,
 * a group caption, a field label), in the same block of text, never in a flex row with a gap
 * and never on its own. It brings its own spacing, is centred on the line it sits on (any
 * font size) and is glued to the label's last character, so it never wraps onto a line alone.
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
      {/* WORD JOINER: no line break between the label and the ⓘ. */}
      {"\u2060"}
      {/* One line tall and top-aligned: the ⓘ's centre is the line's centre, whatever the size. */}
      <span className="ml-0.5 inline-flex h-[1lh] items-center align-top">
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`關於${label}`}
              className="relative inline-grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors before:absolute before:-inset-2.5 before:content-[''] hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground"
            >
              <Info className="size-3.5" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="bottom"
            align="start"
            className="w-auto max-w-[min(18rem,calc(100vw-1.5rem))] px-3.5 py-2.5 text-[13px] leading-relaxed font-normal"
          >
            {children}
          </PopoverContent>
        </Popover>
      </span>
    </>
  );
}

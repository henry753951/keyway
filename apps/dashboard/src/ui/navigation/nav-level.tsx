import type { ReactNode } from "react";
import type { PageWidth } from "../tokens.js";
import { ViewTransition } from "../view-transition.js";

/**
 * One drill-in level at every width: its own page (a list) or the item opened from it, never
 * both (a token list › a token, a machine's 服務 › one service). `open` is the item's key from
 * the URL (null: the list). The item enters from the right, the list comes back from the left,
 * another item at the same level rises; history decides whether it animates at all
 * (stage-motion.ts). Levels nest: an item can be a `NavLevel` or a `SectionLayout` itself.
 *
 * A page below a section's tab is not a `NavLevel` over the section: pass it to the section's
 * `SectionLayout` as `below`, so tablets and desktops keep the section's header and tabs and push
 * the page inside the pane (DESIGN.md §7). `NavLevel` is for a list page and its items.
 *
 * `depth` is the item's depth below the list when an item has its own deeper pages in this same
 * level (a token's 新增 below the token): 1 by default.
 */
export function NavLevel({
  open,
  list,
  depth = 1,
  width,
  className,
  children,
}: {
  open: string | null;
  list: ReactNode;
  depth?: number;
  width?: PageWidth;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <ViewTransition
      viewKey={open === null ? "list" : `open:${open}`}
      depth={open === null ? 0 : depth}
      width={width}
      className={className}
    >
      {open === null ? list : children}
    </ViewTransition>
  );
}

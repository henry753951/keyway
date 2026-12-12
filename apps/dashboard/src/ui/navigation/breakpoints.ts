/**
 * Where nested navigation changes form (DESIGN.md §7), the same in every app:
 *
 * - below `SPLIT_QUERY` (phones): drill-in. A level shows its list, or the item opened from it.
 * - from `SPLIT_QUERY` (iPad portrait and up): a section's list stays beside (or above, as tabs)
 *   the sub-page it opened.
 * - from `PANES_QUERY` (beside the desktop sidebar): full-height panes (`SplitPanes`) for
 *   readers that need the window's height (mail, announcements).
 */
export const SPLIT_MIN_PX = 768;
export const PANES_MIN_PX = 1024;
export const SPLIT_QUERY = `(min-width: ${SPLIT_MIN_PX}px)`;
export const PANES_QUERY = `(min-width: ${PANES_MIN_PX}px)`;

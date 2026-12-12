import { createContext, useContext } from "react";
import type { Crumb } from "../breadcrumbs.js";
import type { NavInfo } from "../nav-bar-state.js";

/**
 * A page below a section's tab, shown inside the section's content pane on tablets and desktops
 * (DESIGN.md §7, iPadOS Settings pushing a page in its detail column): the section's header and
 * its tabs or split-view list stay, the parent tab stays selected, and only the pane changes.
 *
 * `SectionLayout` provides it around a `below` page from `SPLIT_QUERY` up. Inside it:
 * - `PageHeader` draws the pane's own heading: `‹ parent` and the page's title (small), never a
 *   second large title, breadcrumbs or a claim on the shell's nav bar (the section header has it);
 * - `TabIntro` lends its ⓘ and actions to that heading instead of drawing another title.
 */
export type DetailPane = {
  /** The pane heading's back link and title, for the section header's compact bar. */
  setHeading: (heading: PaneHeading | null) => void;
  /** An ⓘ from the page's `TabIntro`, shown after the pane heading's title. */
  info: NavInfo | undefined;
  setInfo: (info: NavInfo | undefined) => void;
  /** Where the pane heading keeps its actions: `TabIntro` portals its own there. */
  actions: HTMLElement | null;
  setActions: (element: HTMLElement | null) => void;
  /**
   * The section's own URL and the tab the page sits under: a page below the root tab (a member's
   * 概覽) names that tab in its ‹, not the section, whose header is right above it.
   */
  section?: { href: string; tab: string };
};

export type PaneHeading = { back?: Crumb; title?: string };

export const DetailPaneContext = createContext<DetailPane | null>(null);

export const useDetailPane = () => useContext(DetailPaneContext);

/**
 * What a section header's compact bar (desktops, once the large title has scrolled away) shows
 * while a page below a tab is open in the pane: that page's `‹ parent` and title.
 */
export const CompactOverride = createContext<PaneHeading | null>(null);

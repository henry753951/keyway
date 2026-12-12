/**
 * ⌘K command palette data (pages, apps, routes, actions, and members for admins): what can
 * be found, and how a query ranks it. Pure, for tests; the dialog lives in components/command-palette.tsx.
 */
export type PaletteGroup = "動作" | "頁面" | "應用" | "自架服務" | "成員";
export const groupOrder: PaletteGroup[] = ["動作", "頁面", "應用", "自架服務", "成員"];

export type PaletteItem = {
  id: string;
  group: PaletteGroup;
  label: string;
  /** A quiet second line: the parent page, an address, an email. */
  hint?: string;
  /** In-app path, or an app's own URL when `external`. */
  href: string;
  external?: boolean;
  /** More words that should find it (username, hostname, English names). */
  keywords?: string;
};

/** 0 = no match; higher is better: whole label, label prefix, word prefix, anywhere. */
export function score(item: PaletteItem, query: string): number {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const label = item.label.toLowerCase();
  const rest = [item.hint, item.keywords].filter(Boolean).join(" ").toLowerCase();
  let total = 0;
  for (const word of words) {
    if (label === word) total += 8;
    else if (label.startsWith(word)) total += 5;
    else if (label.split(/[\s\-_./·]+/).some((part) => part.startsWith(word))) total += 4;
    else if (label.includes(word)) total += 3;
    else if (rest.includes(word)) total += 1;
    else return 0;
  }
  return total;
}

/**
 * Matching items, best first within each group, groups in a fixed order. With no query only
 * actions and pages show (the rest would be a long dump).
 */
export function searchPalette(
  items: readonly PaletteItem[],
  query: string,
  perGroup = 6,
): PaletteItem[] {
  const empty = !query.trim();
  return groupOrder.flatMap((group) =>
    items
      .filter((item) => item.group === group && (!empty || group === "動作" || group === "頁面"))
      .map((item) => ({ item, rank: score(item, query) }))
      .filter((entry) => entry.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, empty && group === "頁面" ? 12 : perGroup)
      .map((entry) => entry.item),
  );
}

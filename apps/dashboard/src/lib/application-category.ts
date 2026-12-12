/** Where new entries are listed unless another category is chosen (matches the API default). */
export const DEFAULT_CATEGORY = "未分類";

/** Categories by name, with 未分類 always last; the same order as the API's shared list. */
export function sortCategories(categories: Iterable<string>): string[] {
  const unique = new Set([...categories].map((category) => category.trim()).filter(Boolean));
  const named = [...unique]
    .filter((category) => category !== DEFAULT_CATEGORY)
    .sort((a, b) => a.localeCompare(b, "zh-Hant"));
  return unique.has(DEFAULT_CATEGORY) ? [...named, DEFAULT_CATEGORY] : named;
}

/** The section for members' own apps that have no public category. */
export const MEMBER_APPS = "成員的應用";

type Placed = { category: string | null; section: "category" | "member" | "uncategorized" };

export type AppGroup<T> = {
  key: string;
  title: string;
  section: Placed["section"];
  items: T[];
};

/** The section an item is listed under (a category's name, 成員的應用 or 未分類). */
export function sectionTitle(item: Placed): string {
  if (item.section === "member") return MEMBER_APPS;
  if (item.section === "uncategorized") return DEFAULT_CATEGORY;
  return item.category?.trim() || DEFAULT_CATEGORY;
}

/**
 * Every app list's sections, one rule (the API's `section`): the public categories by name,
 * then 成員的應用 (members' apps without a category), then 未分類 (administrators' apps without
 * one). Items keep the order they came in; empty sections are left out.
 */
export function groupBySection<T extends Placed>(items: readonly T[]): AppGroup<T>[] {
  const named = sortCategories(
    items.filter((item) => item.section === "category").map(sectionTitle),
  ).filter((name) => name !== DEFAULT_CATEGORY);
  const groups: AppGroup<T>[] = named.map((name) => ({
    key: `category:${name}`,
    title: name,
    section: "category",
    items: items.filter((item) => item.section === "category" && sectionTitle(item) === name),
  }));
  groups.push(
    {
      key: "member",
      title: MEMBER_APPS,
      section: "member",
      items: items.filter((item) => item.section === "member"),
    },
    {
      key: "uncategorized",
      title: DEFAULT_CATEGORY,
      section: "uncategorized",
      items: items.filter((item) => item.section === "uncategorized"),
    },
  );
  return groups.filter((group) => group.items.length > 0);
}

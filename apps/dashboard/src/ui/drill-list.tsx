import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { NavigationRow, sectionSurface } from "./list.js";

export type DrillItem = {
  href: string;
  icon: LucideIcon;
  title: string;
  /** A short state such as "已啟用" or "2 把"; the details live on the next page. */
  summary?: ReactNode;
  tone?: "default" | "good" | "muted";
  /** A `data-tour` anchor for the guided tour. */
  tour?: string;
};

/**
 * A group of rows, each opening its own page (docs/UI-PATTERNS.md §3): icon, title, a short
 * value on the right, chevron. One line per topic; the detail is one level down.
 */
export function DrillList({
  items,
  onOpen,
  label,
}: {
  items: DrillItem[];
  onOpen: (href: string) => void;
  label?: string;
}) {
  return (
    <ul aria-label={label} className={sectionSurface}>
      {items.map((item) => (
        <NavigationRow
          key={item.href}
          icon={item.icon}
          title={item.title}
          value={item.summary}
          tone={item.tone}
          href={item.href}
          onNavigate={() => onOpen(item.href)}
          tour={item.tour}
        />
      ))}
    </ul>
  );
}

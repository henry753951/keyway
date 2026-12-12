import { rewriteUrl } from "@/lib/navigation/history";
import { useReducedMotion } from "motion/react";
import { useEffect, useState, type MouseEvent } from "react";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";

export type TocItem = { id: string; title: string };

/** The last section whose heading has passed the top of the content area, as the reader scrolls. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0] ?? "");
  useEffect(() => {
    const root = document.getElementById(SCROLL_ROOT_ID);
    const scroller: HTMLElement | Window = root ?? window;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = root ? root.getBoundingClientRect().top : 0;
      const atEnd = root
        ? root.scrollTop + root.clientHeight >= root.scrollHeight - 4
        : window.innerHeight + window.scrollY >= document.body.scrollHeight - 4;
      let current = ids[0] ?? "";
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top - top <= 120) current = id;
      }
      setActive(atEnd ? (ids.at(-1) ?? current) : current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ids]);
  return active;
}

/**
 * 本頁內容: a sticky list beside the article on wide screens (`aside`), a collapsed list at the
 * top on narrower ones (`inline`). Links are real anchors; a click scrolls the content area.
 */
export function TableOfContents({
  items,
  variant,
}: {
  items: TocItem[];
  variant: "aside" | "inline";
}) {
  const reduced = useReducedMotion();
  const [ids] = useState(() => items.map((item) => item.id));
  const active = useActiveSection(ids);
  function go(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    rewriteUrl(`#${id}`);
    target.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }
  const links = (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.id}>
          <a
            href={`#${item.id}`}
            onClick={(event) => go(event, item.id)}
            aria-current={variant === "aside" && active === item.id ? "location" : undefined}
            className={cn(
              "block rounded-lg px-2.5 py-1.5 text-[13px] transition-colors hover:text-foreground",
              variant === "aside" && active === item.id
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground",
            )}
          >
            {item.title}
          </a>
        </li>
      ))}
    </ul>
  );
  if (variant === "inline")
    return (
      <details className="group mb-8 rounded-2xl bg-card px-4 py-3 xl:hidden">
        <summary className="cursor-pointer text-[13px] font-medium select-none">本頁內容</summary>
        <nav aria-label="本頁內容" className="mt-2">
          {links}
        </nav>
      </details>
    );
  return (
    <nav aria-label="本頁內容" className="hidden xl:block">
      <div className="sticky top-6">
        <p className="mb-2 px-2.5 text-[12px] font-medium text-muted-foreground">本頁內容</p>
        {links}
      </div>
    </nav>
  );
}

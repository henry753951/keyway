import { Menu, MinusCircle, PlusCircle } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { InsetGroup, Row } from "@/components/inset-group";
import { cn } from "@/lib/utils";
import type { NavNode } from "../navigation";
import { moveItem, TAB_COUNT } from "../tab-bar";

/**
 * 編輯分頁列 (iOS Control Center style), by the names the bar shows: the chosen tabs with ⊖ and a
 * drag handle ≡, the other pages with ⊕. The handle also moves by keyboard (↑ ↓) and announces
 * the new place.
 */
export function TabBarEditor({
  tabs,
  others,
  onChange,
  onReset,
}: {
  tabs: NavNode[];
  others: NavNode[];
  onChange: (tabs: NavNode[]) => void;
  /** Puts the default order back in the draft (saved with 完成). */
  onReset: () => void;
}) {
  const [announcement, setAnnouncement] = useState("");
  const full = tabs.length >= TAB_COUNT;
  const move = (from: number, to: number) => {
    if (to === from || to < 0 || to >= tabs.length) return;
    onChange(moveItem(tabs, from, to));
    setAnnouncement(`「${tabs[from]!.short}」移到第 ${to + 1} 個`);
  };
  return (
    <>
      <InsetGroup
        label="分頁列"
        footnote={
          tabs.length < TAB_COUNT ? `再加入 ${TAB_COUNT - tabs.length} 個。` : "拖動 ≡ 調整順序。"
        }
      >
        <ReorderRows
          tabs={tabs}
          onMove={move}
          onRemove={(node) => onChange(tabs.filter((tab) => tab.path !== node.path))}
        />
      </InsetGroup>
      {others.length > 0 && (
        <InsetGroup label="其他頁面" footnote={full ? "先移除一個分頁，才能加入。" : undefined}>
          {others.map((node) => (
            <Row
              key={node.path}
              leading={
                <button
                  type="button"
                  disabled={full}
                  onClick={() => onChange([...tabs, node])}
                  aria-label={`加入「${node.short}」`}
                  className="-m-2 grid size-10 place-items-center rounded-full text-success disabled:text-muted-foreground/40"
                >
                  <PlusCircle className="size-[22px]" aria-hidden />
                </button>
              }
              label={
                <span className="flex items-center gap-3">
                  <node.icon className="size-[18px] text-muted-foreground" aria-hidden />
                  {node.short}
                </span>
              }
            />
          ))}
        </InsetGroup>
      )}
      <InsetGroup label="預設">
        <Row label="回復預設順序" action onClick={onReset} />
      </InsetGroup>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}

type Drag = { index: number; pointer: number; startY: number; dy: number; height: number };

/** The chosen tabs: drag a handle (pointer events, any input), or ↑ ↓ on the focused handle. */
function ReorderRows({
  tabs,
  onMove,
  onRemove,
}: {
  tabs: NavNode[];
  onMove: (from: number, to: number) => void;
  onRemove: (node: NavNode) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const refocus = useRef<string | null>(null);
  // After a keyboard move the row re-renders in its new place: its handle keeps the focus.
  useLayoutEffect(() => {
    if (refocus.current) handles.current.get(refocus.current)?.focus();
    refocus.current = null;
  });

  const target = drag
    ? Math.max(0, Math.min(tabs.length - 1, drag.index + Math.round(drag.dy / drag.height)))
    : -1;
  const offset = (index: number) => {
    if (!drag) return 0;
    if (index === drag.index) return drag.dy;
    if (drag.index < index && index <= target) return -drag.height;
    if (target <= index && index < drag.index) return drag.height;
    return 0;
  };

  const start = (index: number) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const height = event.currentTarget.closest("li")?.offsetHeight ?? 48;
    setDrag({ index, pointer: event.pointerId, startY: event.clientY, dy: 0, height });
  };
  const follow = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const max = (tabs.length - 1 - drag.index) * drag.height;
    const min = -drag.index * drag.height;
    setDrag({ ...drag, dy: Math.max(min, Math.min(max, event.clientY - drag.startY)) });
  };
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    onMove(drag.index, target);
    setDrag(null);
  };

  return tabs.map((node, index) => (
    <li
      key={node.path}
      style={{ transform: `translateY(${offset(index)}px)` }}
      className={cn(
        "relative bg-card",
        drag?.index === index
          ? "z-10 shadow-lg"
          : drag && "transition-transform duration-150 motion-reduce:transition-none",
      )}
    >
      <Row
        as="div"
        leading={
          <button
            type="button"
            onClick={() => onRemove(node)}
            aria-label={`移除「${node.short}」`}
            className="-m-2 grid size-10 place-items-center rounded-full text-destructive"
          >
            <MinusCircle className="size-[22px]" aria-hidden />
          </button>
        }
        label={
          <span className="flex items-center gap-3">
            <node.icon className="size-[18px] text-muted-foreground" aria-hidden />
            {node.short}
          </span>
        }
        trailing={
          <button
            type="button"
            ref={(element) => {
              if (element) handles.current.set(node.path, element);
              else handles.current.delete(node.path);
            }}
            aria-label={`調整「${node.short}」的順序，第 ${index + 1} 個，共 ${tabs.length} 個`}
            aria-keyshortcuts="ArrowUp ArrowDown"
            onPointerDown={start(index)}
            onPointerMove={follow}
            onPointerUp={end}
            onPointerCancel={() => setDrag(null)}
            onKeyDown={(event) => {
              const to =
                event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : null;
              if (to === null) return;
              event.preventDefault();
              refocus.current = node.path;
              onMove(index, to);
            }}
            // A handle, never a link: no iOS preview, no text selection, no page scroll.
            className="-my-2 -mr-2 grid size-10 cursor-grab touch-none place-items-center rounded-full text-muted-foreground select-none [-webkit-touch-callout:none] active:cursor-grabbing"
          >
            <Menu className="size-5" aria-hidden />
          </button>
        }
      />
    </li>
  ));
}

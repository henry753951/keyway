import { Menu, MinusCircle, PlusCircle } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ActionRow, Row, Section } from "./list.js";
import { cn } from "./lib/utils.js";
import { moveItem, TAB_COUNT, type TabItem } from "./tab-model.js";

/**
 * 編輯分頁列 (iOS Control Center style), by the names the bar shows: the four tabs with ⊖ and a
 * drag handle, the other pages with ⊕. The handle also moves by keyboard (↑ ↓) and announces the
 * new place.
 */
export function TabBarEditor({
  tabs,
  others,
  onChange,
  onReset,
}: {
  tabs: TabItem[];
  others: TabItem[];
  onChange: (tabs: TabItem[]) => void;
  /** Shown while the choice differs from the default order. */
  onReset?: () => void;
}) {
  const [announcement, setAnnouncement] = useState("");
  const full = tabs.length >= TAB_COUNT;
  const move = (from: number, to: number) => {
    if (to === from || to < 0 || to >= tabs.length) return;
    onChange(moveItem(tabs, from, to));
    setAnnouncement(`「${tabs[from]!.label}」移到第 ${to + 1} 個`);
  };
  return (
    <>
      <Section
        caption="分頁列"
        footer={
          tabs.length < TAB_COUNT ? `再加入 ${TAB_COUNT - tabs.length} 個。` : "拖動 ≡ 調整順序。"
        }
      >
        <ReorderRows
          tabs={tabs}
          onMove={move}
          onRemove={(node) => onChange(tabs.filter((tab) => tab !== node))}
        />
      </Section>
      {others.length > 0 && (
        <Section caption="其他頁面" footer={full ? "先移除一個分頁，才能加入。" : undefined}>
          {others.map((node) => (
            <Row
              key={node.id}
              leading={
                <button
                  type="button"
                  disabled={full}
                  onClick={() => onChange([...tabs, node])}
                  aria-label={`加入「${node.label}」`}
                  className="-m-2 grid size-10 place-items-center rounded-full text-success disabled:text-muted-foreground/40"
                >
                  <PlusCircle className="size-[22px]" aria-hidden />
                </button>
              }
              icon={undefined}
              label={
                <span className="flex items-center gap-3">
                  <node.icon className="size-[18px] text-muted-foreground" aria-hidden />
                  {node.label}
                </span>
              }
            />
          ))}
        </Section>
      )}
      {onReset && (
        <Section label="預設">
          <ActionRow label="回復預設順序" onClick={onReset} />
        </Section>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}

type Drag = { index: number; pointer: number; startY: number; dy: number; height: number };

/** The four tabs: drag a handle (pointer events, any input), or ↑ ↓ on the focused handle. */
function ReorderRows({
  tabs,
  onMove,
  onRemove,
}: {
  tabs: TabItem[];
  onMove: (from: number, to: number) => void;
  onRemove: (node: TabItem) => void;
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
      key={node.id}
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
            aria-label={`移除「${node.label}」`}
            className="-m-2 grid size-10 place-items-center rounded-full text-destructive"
          >
            <MinusCircle className="size-[22px]" aria-hidden />
          </button>
        }
        label={
          <span className="flex items-center gap-3">
            <node.icon className="size-[18px] text-muted-foreground" aria-hidden />
            {node.label}
          </span>
        }
        trailing={
          <button
            type="button"
            ref={(element) => {
              if (element) handles.current.set(node.id, element);
              else handles.current.delete(node.id);
            }}
            aria-label={`調整「${node.label}」的順序，第 ${index + 1} 個，共 ${tabs.length} 個`}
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
              refocus.current = node.id;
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

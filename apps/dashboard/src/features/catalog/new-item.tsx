import { Check, Minus } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { FlowFooter } from "@/ui/flow-dialog";
import { Footnote } from "@/ui/list";
import { Segmented } from "@/ui/segmented";
import { Button } from "@/ui/button";

import { kindName, picker } from "./app-kinds";
import { AppKindPicture } from "./app-kind-picture";
import { tourAnchors } from "@/features/tours/catalog";
import { useMediaQuery } from "@/ui/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

const notes: Record<NewKind, string> = {
  bookmark: "只是目錄裡的連結，網址本身不受保護。",
  sso: "服務透過 OIDC 或 SAML 向 Keyway 確認身分。",
  route: "入口依存取規則轉送到可連線的服務。",
};

const ORDER: NewKind[] = ["bookmark", "sso", "route"];

/**
 * 新增應用's first step, inside its dialog (2026-12-06): the three kinds (tiles; a segmented
 * control on phones), one picture that morphs between them, and the table that compares what
 * each protects. Labels only; 說明 explains.
 */
export function NewItemChooser({
  kind,
  setKind,
  routeBlocked,
  routePending = false,
  onNext,
}: {
  kind: NewKind;
  setKind: (kind: NewKind) => void;
  /** Why a 自架服務 cannot be added yet (no domain), or null. */
  routeBlocked: string | null;
  /** 自架服務's settings are still loading: 下一步 waits (a spinner only past 300 ms). */
  routePending?: boolean;
  onNext: () => void;
}) {
  const phone = !useMediaQuery("(min-width: 640px)");
  const blocked = kind === "route" ? routeBlocked : null;
  const swipe = useRef<{ x: number; y: number; pointer: number } | null>(null);

  return (
    <div data-tour={tourAnchors.appKind} className="flex flex-col gap-4">
      {phone ? (
        <Segmented
          label="要新增什麼"
          value={kind}
          onChange={setKind}
          stretch
          options={ORDER.map((value) => ({
            value,
            label: value === "sso" ? "單一登入" : kindName[value],
          }))}
        />
      ) : (
        <Tiles kind={kind} setKind={setKind} />
      )}

      <section
        aria-label={`${kindName[kind]}：訪客怎麼連到服務`}
        className="touch-pan-y group-surface bg-card px-3 pt-2 pb-3"
        // Phones: a sideways swipe on the picture moves to the next kind.
        onPointerDown={(event) => {
          if (event.pointerType === "touch" && event.isPrimary)
            swipe.current = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onPointerUp={(event) => {
          const from = swipe.current;
          swipe.current = null;
          if (!from || from.pointer !== event.pointerId) return;
          const dx = event.clientX - from.x;
          if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(event.clientY - from.y) * 1.5) return;
          const index = ORDER.indexOf(kind) + (dx < 0 ? 1 : -1);
          if (index >= 0 && index < ORDER.length) setKind(ORDER[index]!);
        }}
      >
        <AppKindPicture
          kind={kind}
          compact={phone}
          note={<Footnote className="mt-0 sm:px-0">{notes[kind]}</Footnote>}
        />
      </section>

      {phone ? <KindChecks kind={kind} /> : <Compare kind={kind} setKind={setKind} />}

      <FlowFooter>
        <div className="flex items-center gap-3">
          {blocked && (
            <output className="min-w-0 flex-1 text-[13px] text-warning">{blocked}</output>
          )}
          <Button
            data-tour="app-new-next"
            className="ml-auto h-11 min-w-32 rounded-full max-sm:flex-1"
            disabled={Boolean(blocked) || (kind === "route" && routePending)}
            pending={kind === "route" && routePending}
            type="button"
            onClick={() => !blocked && !(kind === "route" && routePending) && onNext()}
          >
            下一步
          </Button>
        </div>
      </FlowFooter>
    </div>
  );
}

/** The kinds as tiles: a radio group, arrow keys move between them. */
function Tiles({ kind, setKind }: { kind: NewKind; setKind: (kind: NewKind) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const target = (index + step + ORDER.length) % ORDER.length;
    setKind(ORDER[target]!);
    refs.current[target]?.focus();
  }
  return (
    <div role="radiogroup" aria-label="要新增什麼" className="grid shrink-0 grid-cols-3 gap-2.5">
      {ORDER.map((value, index) => {
        const on = value === kind;
        const Icon = kindMeta[value].icon;
        return (
          <button
            key={value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            // Same roving focus as the phone Segmented, with a leading icon and two lines.
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => setKind(value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "flex min-w-0 items-center gap-3 group-surface bg-card p-3 text-left ring-inset transition-[box-shadow,color] duration-200 motion-reduce:transition-none",
              on
                ? "text-foreground ring-2 ring-primary"
                : "text-muted-foreground ring-0 hover:bg-muted/60",
              "focus-inset [--focus-offset:-4px]",
            )}
          >
            <span
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-xl transition-colors duration-200 motion-reduce:transition-none",
                on ? "bg-primary text-primary-foreground" : "bg-muted",
              )}
            >
              <Icon className="size-[18px]" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">{kindName[value]}</span>
              <span className="block truncate text-[13px] text-muted-foreground">
                {picker[value].short}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ── What each kind protects ──────────────────────────────────────────────────

type Cell = true | false | string;
const ROWS: { label: string; cells: Record<NewKind, Cell> }[] = [
  { label: "可加入目錄", cells: { bookmark: true, sso: true, route: true } },
  { label: "Keyway 登入", cells: { bookmark: false, sso: "服務自己檢查", route: "入口可要求" } },
  { label: "限角色・外部人員", cells: { bookmark: false, sso: false, route: true } },
  { label: "路徑規則・權杖", cells: { bookmark: false, sso: false, route: true } },
];

function CellMark({ cell }: { cell: Cell }): ReactNode {
  if (cell === true) return <Check className="mx-auto size-4 text-success" aria-label="有" />;
  if (cell === false)
    return <Minus className="mx-auto size-4 text-muted-foreground/60" aria-label="沒有" />;
  return <span className="text-[13px]">{cell}</span>;
}

/** Tablets and desktops: the three kinds side by side; the chosen one's column stands out. */
function Compare({ kind, setKind }: { kind: NewKind; setKind: (kind: NewKind) => void }) {
  return (
    <table className="w-full shrink-0 table-fixed border-separate border-spacing-0 overflow-hidden group-surface bg-card text-center text-[14px]">
      <caption className="sr-only">三種應用的保護</caption>
      <thead>
        <tr>
          <td className="w-[30%]">
            <span className="sr-only">保護</span>
          </td>
          {ORDER.map((value) => (
            <th
              key={value}
              scope="col"
              className={cn(
                "cursor-pointer px-3 pt-3 pb-2 font-semibold transition-[opacity,background-color] duration-200 motion-reduce:transition-none",
                value === kind ? "bg-primary/8" : "opacity-45",
              )}
            >
              <button
                type="button"
                className="focus-inset min-h-8 w-full"
                onClick={() => setKind(value)}
              >
                {kindName[value]}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ROWS.map((row, index) => (
          <tr key={row.label}>
            <th
              scope="row"
              className={cn(
                "px-4 py-2 text-left font-normal text-muted-foreground",
                index > 0 && "border-t border-border/70",
              )}
            >
              {row.label}
            </th>
            {ORDER.map((value) => (
              <td
                key={value}
                className={cn(
                  "px-3 py-2 transition-colors duration-200 motion-reduce:transition-none",
                  index > 0 && "border-t border-border/70",
                  value === kind && "bg-primary/8 font-medium",
                  index === ROWS.length - 1 && "pb-3",
                )}
              >
                {/* Only the marks fade: the row's hairline stays whole. */}
                <span
                  className={cn(
                    "block transition-opacity duration-200 motion-reduce:transition-none",
                    value !== kind && "opacity-45",
                  )}
                >
                  <CellMark cell={row.cells[value]} />
                </span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Phones: the chosen kind's rows only. */
function KindChecks({ kind }: { kind: NewKind }) {
  return (
    <ul
      aria-label={`${kindName[kind]}的保護`}
      className="shrink-0 overflow-hidden group-surface bg-card text-[14px]"
    >
      {ROWS.map((row, index) => (
        <li
          key={row.label}
          className={cn(
            "flex min-h-11 items-center justify-between gap-3 px-4 py-2",
            index > 0 && "border-t border-border/70",
          )}
        >
          <span className="text-muted-foreground">{row.label}</span>
          <span className="min-w-6 text-right">
            <CellMark cell={row.cells[kind]} />
          </span>
        </li>
      ))}
    </ul>
  );
}

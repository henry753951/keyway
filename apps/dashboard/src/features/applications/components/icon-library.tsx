import { Check, Pipette, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "@/ui/input";
import { cn } from "@/ui/lib/utils";
import { ICON_SWATCHES, iconGlyphColor, normalizeIconColor } from "@/lib/icon-colors";
import { catalog, moveInGrid, searchCatalog, type CatalogIcon } from "../lib/icon-catalog";
import type { IconChoice, IconPreviewKind } from "./icon-picker";

const byName = new Map(catalog.map((item) => [item.name, item]));
/** Each cell: at least 44 px for touch, the glyph at 22 px. */
const CELL = 48;

/** The preset as it will be stored: the glyph at 55 % of a tile filled with the colour. */
export function PresetTile({
  icon: Icon,
  color,
  className,
}: {
  icon: CatalogIcon["data"];
  color: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      style={{ backgroundColor: color, color: iconGlyphColor(color) }}
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-[24%]",
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-foreground/8 after:ring-inset",
        className,
      )}
    >
      <Icon size="55%" color="currentColor" />
    </span>
  );
}

/**
 * Search, the glyph grid, the colour row and a preview at the size the icon has in 我的應用.
 * The choice lives in the picker (`value`, `onChange`), so 套用 sits in the sheet's footer.
 */
export default function IconLibrary({
  value,
  onChange,
  name,
  preview,
}: {
  value: IconChoice;
  onChange: (next: IconChoice) => void;
  /** The app's or link's name, shown beside the preview. */
  name: string;
  preview: IconPreviewKind;
}) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => searchCatalog(catalog, query), [query]);
  const chosen = value.icon ? byName.get(value.icon) : undefined;
  return (
    <div className="flex flex-col gap-4 pb-6">
      <Preview icon={chosen} value={value} name={name} kind={preview} />
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋圖示（英文）"
          aria-label="搜尋圖示"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          className="h-11 rounded-xl border-0 bg-muted pl-9 text-[15px] md:text-[15px]"
        />
      </div>
      <IconGrid
        icons={results}
        selected={chosen?.name ?? null}
        onSelect={(icon) => onChange({ ...value, icon })}
      />
      <Colors
        legend="底色"
        name="icon-color"
        value={value.color}
        onChange={(color) => onChange({ ...value, color })}
        // A link's glyph may sit on the chip itself; an app icon is always a tile.
        none={preview === "link" ? "transparent" : undefined}
      />
      {preview === "link" && value.color === null && (
        <Colors
          legend="圖示顏色"
          name="glyph-color"
          value={value.glyphColor}
          onChange={(glyphColor) => onChange({ ...value, glyphColor })}
          none="ink"
        />
      )}
    </div>
  );
}

function Preview({
  icon,
  value,
  name,
  kind,
}: {
  icon: CatalogIcon | undefined;
  value: IconChoice;
  name: string;
  kind: IconPreviewKind;
}) {
  const tile = icon ? (
    value.color === null ? (
      // No background: the glyph on the chip, in the chip's text colour unless one is chosen.
      <icon.data
        size={16}
        color={value.glyphColor ?? "currentColor"}
        aria-hidden
        className="shrink-0"
      />
    ) : (
      <PresetTile
        icon={icon.data}
        color={value.color}
        className={kind === "app" ? "size-10" : "size-4"}
      />
    )
  ) : (
    <span
      aria-hidden
      className={cn(
        "shrink-0 rounded-[24%] bg-muted ring-1 ring-foreground/8 ring-inset",
        kind === "app" ? "size-10" : "size-4",
      )}
    />
  );
  // As it shows in 我的應用: an app's row, or a link's chip under it.
  return (
    <figure
      aria-label={icon ? `預覽：${icon.label}` : "尚未選擇圖示"}
      className="sticky top-0 z-10 flex min-h-[3.75rem] items-center gap-3 rounded-2xl bg-card px-4 py-2.5 shadow-[0_8px_16px_-12px_rgb(0_0_0/0.25)] group-surface"
    >
      {kind === "app" ? (
        <>
          {tile}
          <span className="min-w-0 truncate text-[15px] font-medium">{name}</span>
        </>
      ) : (
        <span className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-muted px-3 text-[13px] font-medium">
          {tile}
          <span className="truncate">{name}</span>
        </span>
      )}
    </figure>
  );
}

/** One tab stop. Native buttons activate with Enter or Space, arrows move the focus. */
function IconGrid({
  icons,
  selected,
  onSelect,
}: {
  icons: CatalogIcon[];
  selected: string | null;
  onSelect: (name: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(selected);
  const current = Math.max(
    0,
    icons.findIndex((icon) => icon.name === focused),
  );
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const active = root.querySelector<HTMLElement>('[tabindex="0"]');
    root.scrollTop = active ? active.offsetTop : 0;
  }, [icons]);
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const root = scroller.current;
    if (!root) return;
    const columns = getComputedStyle(root).gridTemplateColumns.split(" ").length;
    const next = moveInGrid(
      event.key,
      index,
      icons.length,
      columns,
      Math.max(1, Math.floor(root.clientHeight / CELL)),
    );
    if (next === null) return;
    event.preventDefault();
    root.querySelectorAll("button")[next]?.focus();
  }
  if (!icons.length)
    return (
      <p className="grid h-[min(40dvh,288px)] place-items-center text-[15px] text-muted-foreground">
        找不到符合的圖示
      </p>
    );
  return (
    <div
      ref={scroller}
      className="relative grid h-[min(40dvh,288px)] auto-rows-[48px] grid-cols-[repeat(auto-fill,minmax(48px,1fr))] content-start overflow-y-auto overscroll-contain rounded-2xl bg-card"
    >
      {icons.map((icon, index) => (
        <button
          key={icon.name}
          type="button"
          tabIndex={index === current ? 0 : -1}
          aria-pressed={icon.name === selected}
          aria-label={icon.label}
          title={icon.label}
          onKeyDown={(event) => move(event, index)}
          onFocus={() => setFocused(icon.name)}
          onClick={() => {
            setFocused(icon.name);
            onSelect(icon.name);
          }}
          className={cn(
            "m-0.5 grid place-items-center rounded-xl text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            icon.name === selected && "bg-primary text-primary-foreground hover:bg-primary",
          )}
        >
          <icon.data size={22} aria-hidden />
        </button>
      ))}
    </div>
  );
}

/**
 * One colour: an optional first choice without a colour (`transparent`: no background; `ink`:
 * the chip's text colour), the fixed swatches, then any colour (system picker or #RRGGBB).
 */
function Colors({
  legend,
  name,
  value,
  onChange,
  none,
}: {
  legend: string;
  /** The radio group's name and the 色碼 field's id. */
  name: string;
  value: string | null;
  onChange: (color: string | null) => void;
  none?: "transparent" | "ink";
}) {
  // What is being typed into 色碼, until it leaves the field; otherwise the chosen colour.
  const [draft, setDraft] = useState<string | null>(null);
  const typed = draft ?? value ?? "";
  const custom = value !== null && !(ICON_SWATCHES as readonly string[]).includes(value);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="px-4 pb-2 text-[13px] text-muted-foreground">{legend}</legend>
      <div className="flex flex-wrap gap-0.5 px-2">
        {none && (
          <Swatch
            name={name}
            color={null}
            label={none === "transparent" ? "透明" : "預設"}
            checked={value === null}
            onSelect={() => onChange(null)}
          />
        )}
        {ICON_SWATCHES.map((swatch, index) => (
          <Swatch
            key={swatch}
            name={name}
            color={swatch}
            label={swatchNames[index] ?? swatch}
            checked={value === swatch}
            onSelect={() => onChange(swatch)}
          />
        ))}
        <label
          className="relative grid size-11 cursor-pointer place-items-center rounded-full"
          title="其他顏色"
        >
          <span
            aria-hidden
            className={cn(
              "grid size-8 place-items-center rounded-full ring-1 ring-foreground/15 ring-inset",
              custom && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
            )}
            style={
              custom
                ? { backgroundColor: value, color: iconGlyphColor(value) }
                : {
                    background:
                      "conic-gradient(#e5484d, #ffc53d, #30a46c, #0090ff, #8e4ec6, #e5484d)",
                  }
            }
          >
            <Pipette className={cn("size-4", !custom && "text-white")} />
          </span>
          <input
            type="color"
            aria-label={`${legend}：其他顏色`}
            value={(value ?? "#1C2024").toLowerCase()}
            onChange={(event) => {
              const next = normalizeIconColor(event.target.value);
              if (next) onChange(next);
            }}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
      </div>
      <div className="flex items-center gap-2 px-4">
        <label htmlFor={`${name}-hex`} className="text-[13px] text-muted-foreground">
          色碼
        </label>
        <Input
          id={`${name}-hex`}
          value={typed}
          maxLength={7}
          inputMode="text"
          placeholder="#RRGGBB"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={typed !== "" && normalizeIconColor(typed) === null}
          onChange={(event) => {
            const raw = event.target.value;
            const text = raw === "" || raw.startsWith("#") ? raw : `#${raw}`;
            setDraft(text);
            const next = normalizeIconColor(text);
            if (next) onChange(next);
          }}
          onBlur={() => setDraft(null)}
          className="h-9 w-28 rounded-lg border-0 bg-muted font-mono text-[14px] md:text-[14px]"
        />
      </div>
    </fieldset>
  );
}

const swatchNames = ["紅", "橘", "琥珀", "綠", "青", "藍", "靛", "紫", "桃紅", "石墨"];

/** A native radio, so arrow keys move through the row as in any radio group. */
function Swatch({
  name,
  color,
  label,
  checked,
  onSelect,
}: {
  name: string;
  /** null: the choice without a colour (透明 or 預設). */
  color: string | null;
  label: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <label className="grid size-11 cursor-pointer place-items-center rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
      <input
        type="radio"
        name={name}
        value={color ?? "none"}
        checked={checked}
        onChange={onSelect}
        aria-label={label}
        className="sr-only"
      />
      <span
        aria-hidden
        className={cn(
          "grid size-8 place-items-center rounded-full ring-1 ring-foreground/10 ring-inset",
          checked && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
          // No colour: a crossed-out empty circle (透明) or the text colour (預設).
          color === null &&
            (label === "透明"
              ? "bg-[linear-gradient(to_top_right,transparent_calc(50%-1px),var(--color-destructive)_calc(50%-1px),var(--color-destructive)_calc(50%+1px),transparent_calc(50%+1px))] bg-card ring-foreground/25"
              : "bg-card text-[15px] font-semibold text-foreground ring-foreground/25"),
        )}
        style={color ? { backgroundColor: color, color: iconGlyphColor(color) } : undefined}
      >
        {checked ? (
          <Check className={cn("size-4", color === null && "text-foreground")} />
        ) : (
          // 預設 follows the text colour: shown as a letter in it.
          color === null && label === "預設" && "A"
        )}
      </span>
    </label>
  );
}

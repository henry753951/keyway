import { ChevronRight, Loader2, type LucideIcon } from "lucide-react";
import { createContext, useContext, useId, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import { InfoTip } from "./info-tip";

const InGroup = createContext(false);

/** Whether rows render inside an InsetGroup's list (choice rows wrap themselves otherwise). */
export const useInGroup = () => useContext(InGroup);

/**
 * Settings-style groups (docs/UI-PATTERNS.md §1b, §3): a short caption, rows on one rounded surface
 * inset from the page edges at every width (never edge to edge), at most one footnote line. No
 * borders: the surface and hairlines between rows do the grouping.
 *
 * Different kinds of item go in different groups, or one level down; never one long stack.
 */
export function InsetGroup({
  caption,
  info,
  action,
  footnote,
  label,
  children,
  className,
}: (
  | {
      /** A few words above the group (「登入方式」). */
      caption: ReactNode;
      /** Longer explanation of the group, behind an ⓘ right after the caption. */
      info?: ReactNode;
    }
  | {
      caption?: undefined;
      /**
       * Never without a caption: an ⓘ always follows a visible label. Give the group a caption,
       * put the explanation behind the page's ⓘ (TabIntro), or use the one-line footnote.
       */
      info?: undefined;
    }
) & {
  /** A text action at the caption's right (「新增」). */
  action?: ReactNode;
  /** One line under the group. */
  footnote?: ReactNode;
  /** Accessible name when there is no caption. */
  label?: string;
  /** Kept for callers inside a sheet or a dialog: groups are always inset now, at every width. */
  inset?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const captionText = typeof caption === "string" ? caption : label;
  return (
    <section aria-label={captionText} className={cn("mb-7 last:mb-0", className)}>
      {(caption || action) && (
        <div className={cn("mb-1.5 flex min-h-7 items-end justify-between gap-3", "px-4")}>
          <h2 className="min-w-0 text-[13px] font-medium text-muted-foreground">
            {caption}
            {caption && info && <InfoTip label={captionText ?? "這一組"}>{info}</InfoTip>}
          </h2>
          {action && <div className="flex shrink-0 items-center gap-1 text-[13px]">{action}</div>}
        </div>
      )}
      <ul className="overflow-hidden rounded-2xl bg-card">
        <InGroup.Provider value>{children}</InGroup.Provider>
      </ul>
      {footnote && <Footnote>{footnote}</Footnote>}
    </section>
  );
}

/** One line under a group. Longer text belongs behind an ⓘ. */
export function Footnote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("mt-1.5 px-4 text-[13px] text-muted-foreground", className)}>{children}</p>
  );
}

export type RowTone = "default" | "good" | "warn" | "bad" | "muted";

const toneClass: Record<RowTone, string> = {
  default: "text-muted-foreground",
  good: "text-success",
  warn: "text-warning",
  bad: "text-destructive",
  muted: "text-muted-foreground",
};

/**
 * One row: icon · label · value · chevron (or a switch, a button, anything in `trailing`).
 *
 * - `href`: the row opens a page (chevron). `onClick`: the row is a button (an action row such as
 *   「停用驗證器」, `destructive` for red). Neither: a static row (a value to read).
 * - `value`: a few words on the right («2 把», 「已開啟」); `tone` colours it.
 * - `detail`: a short second line under the label, for lists of things (a device's last use).
 */
export function Row({
  icon: Icon,
  leading,
  label,
  detail,
  value,
  tone = "default",
  trailing,
  href,
  onNavigate,
  onClick,
  destructive,
  action,
  busy,
  disabled,
  chevron,
  selected,
  external,
  as = "li",
}: {
  icon?: LucideIcon;
  /** Instead of `icon`: an avatar or an app's own icon. */
  leading?: ReactNode;
  label: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
  tone?: RowTone;
  trailing?: ReactNode;
  href?: string;
  /** With `href`: a section's own router instead of the app's. */
  onNavigate?: () => void;
  onClick?: () => void;
  destructive?: boolean;
  /** An action row (「新增 Passkey」): the label reads as a button. */
  action?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** Force the chevron on or off (default: on for links). */
  chevron?: boolean;
  /** With `href`: the open item beside a list (a split view's reader). */
  selected?: boolean;
  /** Opens elsewhere (another app); a plain link in a new tab. */
  external?: boolean;
  /** `div` when the row sits inside another list item (a SwipeRow). */
  as?: "li" | "div";
}) {
  const Item = as;
  const showChevron = chevron ?? (href !== undefined && !external);
  const body = (
    <>
      {(Icon || leading) && (
        <span className="shrink-0">
          {leading ?? (
            <span
              className={cn(
                "grid size-8 place-items-center rounded-[9px] bg-muted text-foreground/75",
                destructive && "bg-destructive/10 text-destructive",
                action && "bg-accent text-link",
              )}
            >
              {Icon && <Icon className="size-[18px]" aria-hidden />}
            </span>
          )}
        </span>
      )}
      <span className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2.5 [li+li_&]:border-t [li+li_&]:border-border/80">
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block text-[15px] break-words",
              destructive ? "text-destructive" : action ? "text-link" : "text-foreground",
              disabled && "text-muted-foreground",
            )}
          >
            {label}
          </span>
          {detail && (
            <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
        {value !== undefined && value !== null && value !== false && (
          <span
            className={cn(
              "max-w-[45%] shrink-0 truncate text-right text-[15px] whitespace-nowrap",
              toneClass[tone],
            )}
          >
            {value}
          </span>
        )}
        {busy && (
          <Loader2
            className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
            aria-label="處理中"
          />
        )}
        {trailing && (
          <span className="flex shrink-0 items-center whitespace-nowrap">{trailing}</span>
        )}
        {showChevron && (
          <ChevronRight className="-mr-1 size-4 shrink-0 text-muted-foreground/70" aria-hidden />
        )}
      </span>
    </>
  );
  const rowClass =
    "group flex w-full items-center gap-3 pl-4 pr-4 text-left transition-colors focus-visible:bg-muted/70 focus-visible:outline-none";
  const interactive = "hover:bg-muted/50 active:bg-muted/70";
  if (href !== undefined)
    return (
      <Item>
        {external ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"

            className={cn(rowClass, interactive)}
          >
            {body}
          </a>
        ) : (
          <AppLink
            href={href}
            onNavigate={onNavigate}
            aria-current={selected ? "page" : undefined}
            aria-disabled={disabled || undefined}
            className={cn(rowClass, interactive, selected && "bg-accent hover:bg-accent")}
          >
            {body}
          </AppLink>
        )}
      </Item>
    );
  if (onClick)
    return (
      <Item>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled || busy}

          className={cn(rowClass, interactive, "disabled:cursor-default")}
        >
          {body}
        </button>
      </Item>
    );
  return <Item className={rowClass}>{body}</Item>;
}

/** A text button at a row's end (「登出」, 「連結」), iOS style: no frame, tinted text. */
export function RowButton({
  children,
  onClick,
  destructive,
  busy,
  disabled,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  destructive?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** A fuller accessible name (「登出 iPhone」). */
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      aria-label={label}
      className={cn(
        "-mr-2 inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[15px] transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-50",
        destructive ? "text-destructive" : "text-link",
      )}
    >
      {busy && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
      {children}
    </button>
  );
}

/** A setting that applies at once: label (and a short second line) · switch. */
export function ToggleRow({
  icon: Icon,
  label,
  detail,
  checked,
  disabled,
  busy,
  onChange,
}: {
  icon?: LucideIcon;
  label: ReactNode;
  /** A few words; longer explanations go behind the group's ⓘ. */
  detail?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <li>
      <label htmlFor={id} className="flex w-full cursor-pointer items-center gap-3 pr-4 pl-4">
        {Icon && (
          <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted text-foreground/75">
            <Icon className="size-[18px]" aria-hidden />
          </span>
        )}
        <span className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2.5 [li+li_&]:border-t [li+li_&]:border-border/80">
          <span className="min-w-0 flex-1">
            <span
              className={cn("block text-[15px]", disabled && !checked && "text-muted-foreground")}
            >
              {label}
            </span>
            {detail && (
              <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">
                {detail}
              </span>
            )}
          </span>
          {busy && (
            <Loader2
              className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-label="處理中"
            />
          )}
          <Switch
            id={id}
            checked={checked}
            disabled={disabled || busy}
            onCheckedChange={onChange}
          />
        </span>
      </label>
    </li>
  );
}

/**
 * A form field as a row of a group (docs/UI-PATTERNS.md §1c): the label on the left, the
 * control on the right, iOS style. `stacked` puts the label above (a long text, a picker).
 * Give the control `insetControl` so it has no frame of its own.
 */
export function FieldRow({
  id,
  label,
  stacked = false,
  hint,
  children,
}: {
  /** The control's id, for the label. */
  id?: string;
  label: ReactNode;
  stacked?: boolean;
  /** A few words under the control (a format, an error). */
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="pl-4">
      <div
        className={cn(
          "min-w-0 pr-4 [li+li_&]:border-t [li+li_&]:border-border/80",
          stacked ? "grid gap-1 py-2.5" : "flex min-h-12 items-center gap-3",
        )}
      >
        <label
          htmlFor={id}
          className={cn(
            "shrink-0",
            stacked ? "text-[13px] text-muted-foreground" : "w-[6.5rem] text-[15px] sm:w-32",
          )}
        >
          {label}
        </label>
        <div className="min-w-0 flex-1">
          {children}
          {hint && <p className="pb-2 text-[13px] text-muted-foreground">{hint}</p>}
        </div>
      </div>
    </li>
  );
}

/** A control inside a FieldRow: no frame, no fill; the row is the field. */
export const insetControl =
  "h-12 w-full min-w-0 rounded-none border-0 bg-transparent px-0 text-[15px] shadow-none outline-none placeholder:text-muted-foreground/70 focus:shadow-[inset_0_-1px_0_var(--ring)] disabled:opacity-60 md:text-[15px] dark:bg-transparent";

/** A text action in a group's caption line (「分享」, 「新增」): tinted, no frame. */
export function GroupAction({
  children,
  onClick,
  icon: Icon,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  icon?: LucideIcon;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="-mr-2 inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-[15px] text-link transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:text-muted-foreground"
    >
      {Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </button>
  );
}

import { Check, ChevronRight, Copy, type LucideIcon } from "lucide-react";
import { useContext, useEffect, useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip.js";
import { Switch } from "./switch.js";
import { AppLink } from "./navigation/link.js";
import { cn } from "./lib/utils.js";
import { InfoTip } from "./info-tip.js";
import { InSection, useRowFade } from "./lib/group-context.js";
import { DelayedSpinner, useDelayedPending } from "./loading.js";
import { row, sectionGap, type } from "./tokens.js";
import { ValueText } from "./value-text.js";
import { hasSelectionIn, isIdentifier, type TruncateMode } from "./lib/truncate.js";

/*
 * The list family (docs/UI-PATTERNS.md §3), SwiftUI style:
 *
 *   <List>
 *     <Section caption="登入方式" info="…" footer="…">
 *       <NavigationRow href=… icon={KeyRound} title="Passkey" value="2 把" />
 *       <ToggleRow label="…" checked=… onChange=… />
 *       <CopyRow label="Client ID" value=… />
 *     </Section>
 *   </List>
 *
 * Every row is 44 px or taller, adapts from phone to desktop on its own and takes its ⓘ through
 * `info`. Feature code never draws its own row, group surface or hairline.
 */

/** Whether rows render inside a Section (choice rows wrap themselves otherwise). */
export const useInGroup = () => useContext(InSection);

/** The surface a Section draws, for an element that cannot be a Section (a virtual list). */
export const sectionSurface = "overflow-hidden bg-card group-surface";

/** Stacks a page's sections with one rhythm. Optional: a page of Sections is a List already. */
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className}>{children}</div>;
}

type Caption =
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
       * put the explanation behind the page's ⓘ, or use the one-line footer.
       */
      info?: undefined;
    };

/**
 * One group of rows on one surface, a short caption above, at most one footer line below. Inset
 * and rounded at every width (iOS 26 Settings, 2026-12-07); the page background shows between
 * groups. No borders: the surface and the hairlines between rows do the grouping.
 */
export function Section({
  caption,
  info,
  action,
  footer,
  label,
  children,
  className,
  tour,
}: Caption & {
  /** A text action at the caption's right (「新增」): `GroupAction`. */
  action?: ReactNode;
  /** One line under the group. */
  footer?: ReactNode;
  /** Accessible name when there is no caption. */
  label?: string;
  children: ReactNode;
  className?: string;
  /** A `data-tour` anchor on the group. */
  tour?: string;
}) {
  const captionText = typeof caption === "string" ? caption : label;
  return (
    <section aria-label={captionText} data-tour={tour} className={cn(sectionGap, className)}>
      {(caption || action) && (
        <div className={cn("mb-1.5 flex min-h-7 items-end justify-between gap-3", "px-4")}>
          <h2 className={cn("min-w-0", type.caption)}>
            {caption}
            {caption && info && <InfoTip label={captionText ?? "這一組"}>{info}</InfoTip>}
          </h2>
          {action && <div className="flex shrink-0 items-center gap-1 text-[13px]">{action}</div>}
        </div>
      )}
      <ul className={sectionSurface}>
        <InSection.Provider value>{children}</InSection.Provider>
      </ul>
      {footer && <Footnote>{footer}</Footnote>}
    </section>
  );
}

/** One line under a group. Longer text belongs behind an ⓘ. */
export function Footnote({
  children,
  info,
  infoLabel = "這一行",
  className,
}: {
  children: ReactNode;
  /** The line's ⓘ, after its last word. */
  info?: ReactNode;
  /** What the ⓘ is about, for screen readers. */
  infoLabel?: string;
  className?: string;
}) {
  return (
    <p className={cn("mt-1.5 px-4", type.secondary, className)}>
      {children}
      {info && <InfoTip label={infoLabel}>{info}</InfoTip>}
    </p>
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

/** The usual leading tile: an icon on a soft square. */
export function RowIcon({
  icon: Icon,
  tone,
}: {
  icon: LucideIcon;
  tone?: "default" | "destructive" | "action";
}) {
  return (
    <span
      className={cn(
        row.iconTile,
        tone === "destructive" && "bg-destructive/10 text-destructive",
        tone === "action" && "bg-accent text-link",
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
    </span>
  );
}

type RowProps = {
  /**
   * A small mark in its own narrow column before everything, on the first line (an unread dot,
   * Mail style). Rows of one list either all pass it (`null` when unmarked) or none do, so the
   * text keeps one edge.
   */
  marker?: ReactNode;
  icon?: LucideIcon;
  /** Instead of `icon`: an avatar or an app's own icon. */
  leading?: ReactNode;
  label: ReactNode;
  /** The ⓘ after the label. */
  info?: ReactNode;
  /** Small chips right after the label (a state, a role). */
  badges?: ReactNode;
  /** A short second line under the label: one line, cut at its end (`detailLines` for two). */
  detail?: ReactNode;
  /** Lines the second line may take before it is cut (default 1). */
  detailLines?: 1 | 2;
  /** One line, never wrapped: cut at its end, or in its middle for identifiers. */
  value?: ReactNode;
  /** How a long value is cut: `auto` cuts identifiers (URL, email, path, token) in the middle. */
  truncate?: TruncateMode;
  tone?: RowTone;
  /**
   * A long value moves under the label (still one line) when the row is too narrow to give it
   * a sensible width: `"auto"` does so for string values longer than a few words in rows under
   * 28rem wide (a container query, so split panes count too); `true` always; `false` never.
   */
  stack?: "auto" | boolean;
  /** Mono value (an address, an ID). */
  mono?: boolean;
  trailing?: ReactNode;
  selected?: boolean;
  href?: string;
  /** With `href`: a section's own router instead of the app's. */
  onNavigate?: () => void;
  onClick?: () => void;
  destructive?: boolean;
  /** An action row (「新增 Passkey」): the label reads as a button. */
  action?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** Greyed (switched off), still interactive. */
  muted?: boolean;
  /** Force the chevron on or off (default: on for links). */
  chevron?: boolean;
  /** A `data-tour` anchor for the guided tour. */
  tour?: string;
  /** Opens elsewhere (another app); a plain link in a new tab. */
  external?: boolean;
  /** `div` inside a list that already draws the `li` (VirtualList). */
  as?: "li" | "div";
  /** Rises in once on mount (CSS, so it plays from server HTML too); `index` staggers it. */
  appear?: boolean;
  index?: number;
};

/**
 * The one row every variant draws: leading · label (ⓘ, chips, second line) · value · trailing
 * · chevron. Use the named variants below in feature code.
 */
export function Row({
  selected,
  marker,
  icon,
  leading,
  label,
  info,
  badges,
  detail,
  detailLines = 1,
  value,
  truncate = "auto",
  tone = "default",
  stack = "auto",
  mono,
  trailing,
  href,
  onNavigate,
  onClick,
  destructive,
  action,
  busy,
  disabled,
  muted,
  chevron,
  tour,
  external,
  as = "li",
  appear = false,
  index = 0,
}: RowProps) {
  const pending = Boolean(busy);
  const slow = useDelayedPending(pending);
  const fade = useRowFade();
  const showChevron = chevron ?? (href !== undefined && !external);
  const hasValue = value !== undefined && value !== null && value !== false;
  const stacked = hasValue && isLongValue(value, stack);
  const interactive = href !== undefined || onClick !== undefined;
  const labelText = typeof label === "string" ? label : "這一列";
  const body = (
    <>
      {marker !== undefined && (
        <span
          aria-hidden
          className="-mr-1.5 flex w-2 shrink-0 justify-center self-start pt-4 pointer-fine:pt-3.5"
        >
          {marker}
        </span>
      )}
      {(icon || leading) && (
        <span className={cn("shrink-0", muted && "opacity-50")}>
          {leading ??
            (icon && (
              <RowIcon
                icon={icon}
                tone={destructive ? "destructive" : action ? "action" : undefined}
              />
            ))}
        </span>
      )}
      <span className={row.body}>
        {/* Label and value. A long value moves under the label on phones (`stacked`); it never
            pushes the trailing controls and the chevron, which stay on the first line's end. */}
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center gap-3",
            stacked && (stack === true ? "flex-wrap gap-y-0.5" : stackBelow),
          )}
        >
          <span
            className={cn(
              "min-w-0 flex-1",
              stacked && (stack === true ? "basis-full" : stackBasis),
            )}
          >
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span
                className={cn(
                  "line-clamp-2 min-w-0 break-words",
                  type.rowLabel,
                  destructive ? "text-destructive" : action ? "text-link" : "text-foreground",
                  (disabled || muted) && "text-muted-foreground",
                )}
              >
                {label}
                {info && <InfoTip label={labelText}>{info}</InfoTip>}
              </span>
              {badges}
            </span>
            {detail && <Detail lines={detailLines}>{detail}</Detail>}
          </span>
          {hasValue && (
            <span
              className={cn(
                "flex min-w-0 justify-end",
                type.rowLabel,
                toneClass[tone],
                stacked
                  ? stack === true
                    ? "basis-full justify-start"
                    : "max-w-[50%] shrink-0 @max-md:max-w-none @max-md:basis-full @max-md:justify-start"
                  : "max-w-[50%] shrink-0",
              )}
            >
              <ValueText
                truncate={truncate}
                mono={mono}
                reveal={!interactive}
                label={typeof label === "string" ? label : undefined}
              >
                {value}
              </ValueText>
            </span>
          )}
        </span>
        <DelayedSpinner pending={pending} label="處理中" className="size-4 text-muted-foreground" />
        {trailing && <span className="flex shrink-0 items-center">{trailing}</span>}
        {showChevron && (
          <ChevronRight className="-mr-1 size-4 shrink-0 text-muted-foreground/70" aria-hidden />
        )}
      </span>
    </>
  );
  const rowClass = cn(
    "group flex w-full items-center gap-3 text-left",
    row.pad,
    selected && "bg-accent",
  );
  // Selecting a value inside a row (a drag, a long press) is not a tap on the row.
  const unlessSelecting = (event: React.MouseEvent<HTMLElement>) => {
    if (hasSelectionIn(event.currentTarget)) event.preventDefault();
  };
  let content: ReactNode;
  if (href !== undefined)
    content = external ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        onClick={unlessSelecting}
        data-tour={tour}
        className={cn(rowClass, row.interactive)}
      >
        {body}
      </a>
    ) : (
      <AppLink
        aria-current={selected ? "page" : undefined}
        href={href}
        onNavigate={onNavigate}
        // In-app pages load ahead on press, or on a hover or focus that stays (DESIGN.md §6.1);
        // not when a section's own navigation opens something other than href.
        prefetch={!onNavigate}
        // A click that ends a text selection (a drag over a value) does not navigate; dragging
        // across the row selects instead of dragging the link.
        onClick={unlessSelecting}
        draggable={false}
        data-tour={tour}
        aria-disabled={disabled || undefined}
        className={cn(rowClass, row.interactive)}
      >
        {body}
      </AppLink>
    );
  else if (onClick)
    content = (
      <button
        type="button"
        onClick={(event) => {
          if (pending || hasSelectionIn(event.currentTarget)) return;
          onClick();
        }}
        disabled={disabled || slow}
        aria-disabled={pending || undefined}
        data-tour={tour}
        className={cn(rowClass, row.interactive, "disabled:cursor-default")}
      >
        {body}
      </button>
    );
  else
    content = (
      <div data-tour={tour} className={rowClass}>
        {body}
      </div>
    );
  const Item = as === "div" ? "div" : "li";
  return (
    <Item
      className={cn("@container", appear ? "hsl-rise" : fade)}
      style={
        appear && index > 0
          ? ({ "--hsl-delay": `${Math.min(index, 8) * 35}ms` } as React.CSSProperties)
          : undefined
      }
    >
      {content}
    </Item>
  );
}

/** Row values longer than this move under the label in narrow rows (`stack="auto"`). */
const LONG_VALUE = 16;

function isLongValue(value: ReactNode, stack: "auto" | boolean): boolean {
  if (stack !== "auto") return stack;
  return typeof value === "string" && [...value].length > LONG_VALUE;
}

/** In rows under 28rem (container query): the value takes its own line under the label. */
const stackBelow = "@max-md:flex-wrap @max-md:gap-y-0.5";
const stackBasis = "@max-md:basis-full";

/**
 * A row's second line: data, so selectable; one line by default, cut at its end, two with
 * `lines={2}`. A long unbroken token is cut, never pushed onto a hidden line without an ellipsis.
 */
export function Detail({ children, lines = 1 }: { children: ReactNode; lines?: 1 | 2 }) {
  return (
    <span
      data-selectable
      className={cn(
        "mt-0.5 block [overflow-wrap:anywhere]",
        lines === 1 ? "line-clamp-1" : "line-clamp-2",
        type.secondary,
      )}
    >
      {children}
    </span>
  );
}

/**
 * A row that opens a page: icon · title (chips) · subtitle · value · chevron. With `onClick`
 * instead of `href` it opens something that is not a page (a sheet, a step) and still shows the
 * chevron.
 */
export function NavigationRow({
  title,
  subtitle,
  ...props
}: Omit<RowProps, "label" | "detail" | "onClick" | "href"> & {
  title: ReactNode;
  subtitle?: ReactNode;
} & ({ href: string; onClick?: undefined } | { onClick: () => void; href?: undefined })) {
  return (
    <Row label={title} detail={subtitle} {...props} chevron={props.chevron ?? !props.external} />
  );
}

/** A value to read: label · value. A long value goes under the label on phones. */
export function ValueRow(
  props: Omit<RowProps, "href" | "onClick" | "onNavigate" | "external" | "chevron" | "action">,
) {
  return <Row {...props} />;
}

/** A row that does something: tinted (`action` look by default), or red with `destructive`. */
export function ActionRow({
  destructive,
  ...props
}: Omit<RowProps, "href" | "onNavigate" | "external" | "action"> & { onClick: () => void }) {
  return <Row {...props} destructive={destructive} action={!destructive} />;
}

/**
 * A value to copy, with one confirmation (✓ 已複製) everywhere. A short value sits at the row's
 * end; a long one or an identifier (a URL, a token, an address) is the row's main content, so
 * it takes its own line under the label: one mono line cut in the middle, the copy button at
 * its end (`stack`). The value is selectable; selecting it copies all of it.
 */
export function CopyRow({
  label,
  value,
  display,
  mono = true,
  icon,
  info,
  detail,
  stack = "auto",
}: {
  label: ReactNode;
  /** What is copied. */
  value: string;
  /** What is shown, when not `value` itself. */
  display?: ReactNode;
  mono?: boolean;
  icon?: LucideIcon;
  info?: ReactNode;
  detail?: ReactNode;
  /** Under the label (`true`), at the end (`false`), or by length and shape (`"auto"`). */
  stack?: "auto" | boolean;
}) {
  const fade = useRowFade();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const name = typeof label === "string" ? label : "內容";
  const Mark = copied ? Check : Copy;
  const below = stack === "auto" ? [...value].length > LONG_VALUE || isIdentifier(value) : stack;
  const shown = (
    <ValueText
      truncate={display === undefined ? "auto" : "end"}
      mono={mono}
      reveal={false}
      className={cn(!mono && type.rowLabel, !below && "text-muted-foreground")}
    >
      {display ?? value}
    </ValueText>
  );
  const copyButton = (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard.writeText(value).then(
          () => setCopied(true),
          () => toast.error("無法複製，請長按選取。"),
        )
      }
      aria-label={copied ? `已複製${name}` : `複製${name}`}
      title={copied ? "已複製" : "複製"}
      className="-mr-2 grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-inset focus-visible:bg-muted"
    >
      <Mark className={cn("size-4", copied && "text-success")} aria-hidden />
    </button>
  );
  return (
    <li className={cn("@container", fade)}>
      <div className={cn("group relative flex w-full items-center gap-3", row.pad)}>
        {icon && <RowIcon icon={icon} />}
        <span className={row.body}>
          <span className="min-w-0 flex-1">
            <span className={cn("line-clamp-2 block break-words", type.rowLabel)}>
              {label}
              {info && <InfoTip label={name}>{info}</InfoTip>}
            </span>
            {below && <span className="mt-0.5 flex min-w-0 text-muted-foreground">{shown}</span>}
            {detail && <Detail>{detail}</Detail>}
          </span>
          {!below && <span className="flex max-w-[50%] min-w-0 justify-end">{shown}</span>}
          {copyButton}
          <output className="sr-only">{copied ? "已複製" : ""}</output>
        </span>
      </div>
    </li>
  );
}

/** A person or an account: avatar · name (chips) · one line · chevron or a button. */
export function ProfileRow({
  avatar,
  name,
  subtitle,
  ...props
}: Omit<RowProps, "label" | "detail" | "leading" | "icon"> & {
  avatar: ReactNode;
  name: ReactNode;
  subtitle?: ReactNode;
}) {
  return <Row leading={avatar} label={name} detail={subtitle} {...props} />;
}

/**
 * The one primary action at the end of a form-like page that is not a `<form>` with a
 * `SaveBar` (送出移交, 建立): a filled button under the last group, aligned with the groups'
 * column, with the error (if any) right above it. Disabled looks disabled; a press while
 * `busy` does nothing, and the spinner waits 300 ms. Never a text button alone in a group: that
 * reads as an empty field.
 */
export function FormAction({
  children,
  onClick,
  busy,
  disabled,
  destructive,
  error,
}: {
  children: ReactNode;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  /** What went wrong, one line above the button. */
  error?: ReactNode;
}) {
  const pending = Boolean(busy);
  const slow = useDelayedPending(pending);
  return (
    <div className={cn(sectionGap, "grid justify-items-stretch gap-2 sm:justify-items-start")}>
      {error && (
        <p role="alert" className="px-1 text-[14px] text-destructive">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => !pending && onClick()}
        disabled={disabled || slow}
        aria-disabled={pending || undefined}
        aria-busy={pending || undefined}
        className={cn(
          // Disabled stays the primary button, faded: never a grey box that reads as a field.
          "inline-flex h-12 min-w-44 items-center justify-center gap-2 rounded-full px-6 text-[16px] font-semibold transition-[background-color,opacity] select-none focus-on-fill focus-inset active:opacity-80 disabled:cursor-default disabled:opacity-40 disabled:active:opacity-40",
          destructive
            ? "bg-destructive text-white hover:bg-destructive/90"
            : "bg-primary text-primary-foreground hover:bg-primary/90",
        )}
      >
        <DelayedSpinner pending={pending} className="size-4" />
        {children}
      </button>
    </div>
  );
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
  const pending = Boolean(busy);
  const slow = useDelayedPending(pending);
  return (
    <button
      type="button"
      onClick={() => !pending && onClick()}
      disabled={disabled || slow}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      aria-label={label}
      className={cn(
        "-mr-2 inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[15px] transition-colors hover:bg-muted focus-inset focus-visible:bg-muted disabled:opacity-50",
        destructive ? "text-destructive" : "text-link",
      )}
    >
      <DelayedSpinner pending={pending} className="size-4" />
      {children}
    </button>
  );
}

/** A setting that applies at once: label (a short second line) · switch. The row toggles. */
export function ToggleRow({
  icon,
  label,
  info,
  detail,
  checked,
  disabled,
  disabledReason,
  busy,
  onChange,
}: {
  icon?: LucideIcon;
  label: ReactNode;
  info?: ReactNode;
  /** A few words; longer explanations go behind `info`. */
  detail?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  /** Keeps the explanation available by hover, keyboard and touch when this switch is off. */
  disabledReason?: string;
  busy?: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  const [explaining, setExplaining] = useState(false);
  const name = typeof label === "string" ? label : "這個設定";
  const pending = Boolean(busy);
  const slow = useDelayedPending(pending);
  const fade = useRowFade();
  return (
    <li className={fade}>
      <div className={cn("flex w-full items-center gap-3", row.pad)}>
        {icon && <RowIcon icon={icon} />}
        <span className={row.body}>
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block",
                type.rowLabel,
                disabled && !checked && "text-muted-foreground",
              )}
            >
              {/* The label toggles; the ⓘ beside it opens without toggling. */}
              <label htmlFor={id} className="cursor-pointer">
                {label}
              </label>
              {info && <InfoTip label={name}>{info}</InfoTip>}
            </span>
            {detail && (
              <label
                htmlFor={id}
                className={cn("mt-0.5 block cursor-pointer text-pretty", type.secondary)}
              >
                {detail}
              </label>
            )}
          </span>
          <DelayedSpinner
            pending={pending}
            label="處理中"
            className="size-4 text-muted-foreground"
          />
          {disabled && disabledReason ? (
            <Tooltip open={explaining} onOpenChange={setExplaining}>
              <span className="relative inline-flex shrink-0">
                <Switch id={id} disabled checked={checked} className="pointer-events-none" />
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={`關於${name}`}
                    className="absolute top-1/2 left-1/2 size-11 -translate-x-1/2 -translate-y-1/2 rounded-md focus-inset"
                    onClick={(event) => {
                      event.preventDefault();
                      setExplaining(true);
                    }}
                  />
                </TooltipTrigger>
              </span>
              <TooltipContent sideOffset={8} collisionPadding={12} className="max-w-60">
                {disabledReason}
              </TooltipContent>
            </Tooltip>
          ) : (
            <Switch
              id={id}
              checked={checked}
              disabled={disabled || slow}
              aria-busy={pending || undefined}
              onCheckedChange={(value) => !pending && onChange(value)}
            />
          )}
        </span>
      </div>
    </li>
  );
}

/** One choice of a few: label · check mark on the chosen one. Prefer `ChoiceRows` for a set. */
export function ChoiceRow({
  label,
  detail,
  icon,
  selected,
  onSelect,
  disabled,
}: {
  label: ReactNode;
  detail?: ReactNode;
  icon?: LucideIcon;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        disabled={disabled}
        onClick={onSelect}
        className={cn(
          "flex w-full items-center gap-3 text-left",
          row.pad,
          row.interactive,
          "disabled:opacity-50",
        )}
      >
        {icon && <RowIcon icon={icon} />}
        <span className={row.body}>
          <span className="min-w-0 flex-1">
            <span className={cn("block break-words", type.rowLabel)}>{label}</span>
            {detail && <span className={cn("mt-0.5 block", type.secondary)}>{detail}</span>}
          </span>
          <Check
            className={cn("size-5 shrink-0 text-primary", !selected && "invisible")}
            aria-hidden
            strokeWidth={2.5}
          />
        </span>
      </button>
    </li>
  );
}

/**
 * A form field as a row (docs/UI-PATTERNS.md §1c): the label on the left, the control on the
 * right, iOS style. `stacked` puts the label above (a long text, a picker). Give the control
 * `insetControl` so it has no frame of its own.
 */
export function FieldRow({
  id,
  label,
  icon,
  info,
  stacked = false,
  hint,
  children,
}: {
  /** The control's id, for the label. */
  id?: string;
  label: ReactNode;
  icon?: LucideIcon;
  info?: ReactNode;
  stacked?: boolean;
  /** A few words under the control (a format, an error). */
  hint?: ReactNode;
  children: ReactNode;
}) {
  const name = typeof label === "string" ? label : "這個欄位";
  return (
    <li className="pl-4">
      <div
        className={cn(
          "min-w-0 pr-4 [li+li_&]:border-t [li+li_&]:border-border/80",
          stacked ? "grid gap-1 py-2.5" : "flex min-h-12 items-center gap-3",
        )}
      >
        <span
          className={cn(
            "shrink-0",
            icon && "flex items-center gap-2",
            stacked ? type.secondary : cn("w-[6.5rem] sm:w-32", type.rowLabel),
          )}
        >
          {icon && <RowIcon icon={icon} />}
          <label htmlFor={id}>{label}</label>
          {info && <InfoTip label={name}>{info}</InfoTip>}
        </span>
        <div className="min-w-0 flex-1">
          {children}
          {hint && <p className={cn("pb-2", type.secondary)}>{hint}</p>}
        </div>
      </div>
    </li>
  );
}

/** A control inside a FieldRow: no frame, no fill; the row is the field. */
export const insetControl =
  "h-12 w-full min-w-0 rounded-none border-0 bg-transparent px-0 text-[15px] shadow-none outline-none placeholder:text-muted-foreground/70 focus-visible:ring-0 disabled:opacity-60 md:text-[15px] dark:bg-transparent";

/** A text action in a group's caption line (「分享」, 「新增」): tinted, no frame. */
export function GroupAction({
  children,
  onClick,
  icon: Icon,
  disabled,
  tour,
}: {
  children: ReactNode;
  onClick: () => void;
  icon?: LucideIcon;
  disabled?: boolean;
  /** A `data-tour` anchor. */
  tour?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-tour={tour}
      className="-mr-2 inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-[15px] text-link transition-colors hover:bg-muted focus-inset focus-visible:bg-muted disabled:text-muted-foreground"
    >
      {Icon && <Icon className="size-4" aria-hidden />}
      {children}
    </button>
  );
}

/**
 * A row of a log or table on a wide page (a machine's 活動): from `lg` up its cells line up
 * in `template`'s columns under a `ColumnsHeader`; below that it is an ordinary row, label ·
 * second line · value, since columns do not fit a phone.
 */
export function ColumnsRow({
  template,
  cells,
  label,
  detail,
  value,
}: {
  /** CSS grid columns, shared with the `ColumnsHeader`. */
  template: string;
  cells: ReactNode[];
  label: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
}) {
  return (
    <li className={cn("flex", row.pad)}>
      <span className={cn(row.body, "lg:hidden")}>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate", type.rowLabel)}>{label}</span>
          {detail && <span className={cn("mt-0.5 block", type.secondary)}>{detail}</span>}
        </span>
        {value !== undefined && (
          <span className={cn("shrink-0 text-right text-muted-foreground", type.rowLabel)}>
            {value}
          </span>
        )}
      </span>
      <span
        className={cn(row.body, "hidden gap-4 lg:grid lg:items-center", type.rowLabel)}
        style={{ gridTemplateColumns: template }}
      >
        {cells.map((cell, index) => (
          <span key={index} className="min-w-0 truncate">
            {cell}
          </span>
        ))}
      </span>
    </li>
  );
}

/** The column names above `ColumnsRow`s, from `lg` up (in a sticky bar or a caption). */
export function ColumnsHeader({
  template,
  columns,
  className,
}: {
  template: string;
  columns: { label: string; align?: "end" }[];
  className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn("hidden gap-4 px-4 lg:grid", type.caption, className)}
      style={{ gridTemplateColumns: template }}
    >
      {columns.map((column) => (
        <span key={column.label} className={cn("truncate", column.align === "end" && "text-right")}>
          {column.label}
        </span>
      ))}
    </div>
  );
}

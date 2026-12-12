import { createContext, useContext, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ListSkeleton } from "./skeleton.js";
import { DelayedSpinner, PageState, useDelayedPending } from "./loading.js";
import { cn } from "./lib/utils.js";
import { InfoTip } from "./info-tip.js";

export { PageHeader, SectionCrumbs } from "./page-header.js";
export { PageState, LoadError } from "./loading.js";

/** One line and at most one action (docs/UI-PATTERNS.md §1e); detail sits behind an ⓘ. */
export function EmptyState({
  icon,
  title,
  info,
  action,
}: {
  icon?: ReactNode;
  title: ReactNode;
  /** Behind an ⓘ after the line. */
  info?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && (
        <div className="mb-3 grid size-11 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          {icon}
        </div>
      )}
      <p className="text-[15px] text-muted-foreground">
        {title}
        {info && <InfoTip label="這裡">{info}</InfoTip>}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/**
 * @deprecated Use `PageState` (`./loading`) with a skeleton shaped like the page's body. Kept so
 * apps move over page by page: it now follows the same timing (nothing for a fast load, a
 * placeholder only after 300 ms, held at least 300 ms) and the same §6 error row.
 */
export function DataState({
  status,
  message,
  onRetry,
  rows = 3,
}: {
  status: "loading" | "error";
  message?: string;
  onRetry: () => void;
  rows?: number;
}) {
  return (
    <PageState
      status={status}
      message={message}
      onRetry={onRetry}
      skeleton={<ListSkeleton rows={rows} variant="navigation" />}
    />
  );
}

/**
 * How notices line up with what is around them: `start` in a page's column (the default), `center`
 * in a centred one (a full-screen screen, a result), so a short warning never sits off to one side.
 * The container says it once; notices follow.
 */
const NoticeAlignContext = createContext<"start" | "center">("start");

export function NoticeAlign({
  value,
  children,
}: {
  value: "start" | "center";
  children: ReactNode;
}) {
  return <NoticeAlignContext.Provider value={value}>{children}</NoticeAlignContext.Provider>;
}

/** Inline result or error message that stays on the page. */
export function Notice({
  tone = "info",
  children,
  action,
  className,
}: {
  tone?: "info" | "success" | "error" | "warning";
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const centred = useContext(NoticeAlignContext) === "center";
  const content = (
    <>
      <span className={cn("min-w-0", centred ? "text-pretty" : "flex-1")}>{children}</span>
      {action}
    </>
  );
  const style = cn(
    "flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm leading-6",
    // Centred: as wide as its text (up to the column), in the middle, its lines centred.
    centred && "mx-auto w-fit max-w-full justify-center text-center",
    tone === "info" && "bg-muted text-foreground",
    tone === "success" && "bg-success-soft text-success",
    tone === "warning" && "bg-warning-soft text-warning",
    tone === "error" && "bg-destructive/10 text-destructive",
    className,
  );
  return tone === "error" ? (
    <div role="alert" className={style}>
      {content}
    </div>
  ) : (
    <output className={style}>{content}</output>
  );
}

/**
 * A text action on the nav bar's line (docs/UI-PATTERNS.md §1c): 儲存, 完成, 編輯. A form page
 * puts its submit here (`type="submit"` with `form`), not in a box at the bottom.
 */
export function NavButton({
  children,
  onClick,
  type = "button",
  form,
  busy,
  disabled,
  strong = true,
  tour,
  icon: Icon,
  collapse = false,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  /** A tooltip, e.g. why the action is unavailable. */
  title?: string;
  type?: "button" | "submit";
  /** The form's id, for a submit outside the form element. */
  form?: string;
  busy?: boolean;
  disabled?: boolean;
  /** The confirming action (儲存, 完成) is bold; 取消 and 編輯 are not. */
  strong?: boolean;
  /** A `data-tour` anchor for the guided tour. */
  tour?: string;
  /** A leading lucide icon, one size with the nav icons (22px ink). */
  icon?: LucideIcon;
  /**
   * With `icon`: under 640px the words are hidden and the icon alone shows. The words stay the
   * accessible name, so the button still reads as 「終端機」 to a screen reader.
   */
  collapse?: boolean;
}) {
  // Presses stop at once; the greyed text and the spinner wait for a slow action (§6.1).
  const pending = Boolean(busy);
  const slow = useDelayedPending(pending);
  return (
    <button
      type={type}
      form={form}
      onClick={(event) => {
        if (pending) return event.preventDefault();
        onClick?.();
      }}
      disabled={disabled || slow}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      data-tour={tour}
      title={title}
      className={cn(
        "-mr-2 inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[17px] text-link transition-colors hover:bg-muted focus-inset focus-visible:bg-muted disabled:text-muted-foreground/60",
        strong && "font-semibold",
      )}
    >
      <DelayedSpinner pending={pending} className="size-4" />
      {Icon && !pending && <Icon className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />}
      <span className={cn(collapse && Icon && "max-sm:sr-only")}>{children}</span>
    </button>
  );
}

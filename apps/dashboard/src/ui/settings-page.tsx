import { useMediaQuery } from "./hooks/use-media-query.js";
import { ChevronLeft, type LucideIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FlowFooter, useFlowDialog } from "./flow-dialog.js";
import { InfoTip } from "./info-tip.js";
import { useNavBarState } from "./nav-bar-state.js";
import { NavButton } from "./page-layout.js";
import { Button } from "./button.js";
import { useDelayedPending } from "./loading.js";
import { Label } from "./label.js";
import { Switch } from "./switch.js";
import { cn } from "./lib/utils.js";

/*
 * Building blocks for multi-level settings pages (應用路由, 信箱管理, …): a header with the way
 * back, titled groups, the sticky save bar, switch rows, choice rows and role chips.
 */

export type Role = { key: string; label: string };

/** Page title with the way back to the previous level (on every screen size). */
export function SubHeader({
  title,
  description,
  info,
  back,
  onBack,
  actions,
}: {
  title: string;
  description?: ReactNode;
  /** The explanation, behind an ⓘ next to the title. */
  info?: ReactNode;
  back: string;
  onBack: () => void;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5">
      <button
        type="button"
        onClick={onBack}
        className="group -ml-1 mb-2 inline-flex min-h-9 items-center gap-1 rounded-full pr-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft
          className="size-4 transition-transform group-hover:-translate-x-0.5"
          aria-hidden
        />
        {back}
      </button>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-balance break-words lg:text-[28px]">
            {title}
            {/* No paragraph under a title (docs/UI-PATTERNS.md §6): it goes behind the ⓘ. */}
            {(info ?? description) && <InfoTip label={title}>{info ?? description}</InfoTip>}
          </h1>
        </div>
        {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** A small titled group of settings or rows. */
export function Group({
  title,
  children,
  info,
}: {
  title?: string;
  children: ReactNode;
  /** The explanation, behind an ⓘ next to the title. */
  info?: ReactNode;
}) {
  return (
    <section className="mb-6">
      {title && (
        <h2 className="mb-2 min-h-6 px-1 text-[13px] font-medium text-muted-foreground">
          {title}
          {info && <InfoTip label={title}>{info}</InfoTip>}
        </h2>
      )}
      {children}
    </section>
  );
}

/**
 * The primary action of a form page (docs/UI-PATTERNS.md §1c, §2): 儲存, 下一步 or 建立 on the
 * page header's title line, iOS style, and the form's error under the title. Render it inside
 * the form: it submits that form (checks and all), and Enter in a field still submits.
 *
 * `secondary` (上一步, 取消) sits before it as a quiet text action. A page without a header
 * (none today) gets the old sticky bar at the bottom.
 */
export function SaveBar({
  label,
  busy,
  disabled,
  error,
  secondary,
  tour,
}: {
  label: string;
  busy: boolean;
  /** A `data-tour` anchor on the visible submit (tours point at it). */
  tour?: string;
  disabled?: boolean;
  error?: string;
  secondary?: { label: string; onClick: () => void };
}) {
  const submitter = useRef<HTMLButtonElement>(null);
  const slow = useDelayedPending(busy);
  const goBack = () => {
    if (!busy) secondary?.onClick();
  };
  const { actions, notice } = useNavBarState();
  const flow = useFlowDialog();
  // Two actions (上一步 · 下一步) do not fit a phone's top bar beside its title: there they stay
  // in the bar at the bottom of the form. One action joins the top bar everywhere.
  const phone = useMediaQuery("(max-width: 1023.98px)");
  // Inside a FlowDialog the pair goes to the dialog's footer, never to the page behind it.
  if (flow?.footer)
    return (
      <>
        <button
          ref={submitter}
          type="submit"
          disabled={busy || disabled}
          tabIndex={-1}
          aria-hidden
          className="sr-only"
        />
        <FlowFooter>
          {error && (
            <p role="alert" className="mb-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            {secondary && (
              <Button
                type="button"
                variant="ghost"
                className="h-11 rounded-full px-4"
                disabled={slow}
                onClick={goBack}
              >
                {secondary.label}
              </Button>
            )}
            <Button
              type="button"
              data-tour={tour}
              className="ml-auto h-11 min-w-32 rounded-full max-sm:flex-1"
              pending={busy}
              disabled={disabled}
              onClick={() => submitter.current?.form?.requestSubmit(submitter.current)}
            >
              {label}
            </Button>
          </div>
        </FlowFooter>
      </>
    );
  const live = actions?.isConnected && !(phone && secondary) ? actions : null;
  if (!live)
    return (
      <div
        data-scroll-inset=""
        className="sticky bottom-0 z-20 -mx-4 mt-6 -mb-6 bg-background/90 px-4 py-3 backdrop-blur lg:mx-0 lg:-mb-9 lg:px-0"
      >
        {error && (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center gap-2">
          {secondary && (
            <Button
              type="button"
              variant="ghost"
              className="h-11 rounded-full"
              disabled={slow}
              onClick={goBack}
            >
              {secondary.label}
            </Button>
          )}
          <Button
            ref={submitter}
            type="submit"
            data-tour={tour}
            className="ml-auto h-11 min-w-32 rounded-full"
            pending={busy}
            disabled={disabled}
          >
            {label}
          </Button>
        </div>
      </div>
    );
  return (
    <>
      {/* The form's own submit button: Enter in a field, and what the title-line action presses. */}
      <button
        ref={submitter}
        type="submit"
        disabled={busy || disabled}
        tabIndex={-1}
        aria-hidden
        className="sr-only"
      />
      {createPortal(
        <>
          {secondary && (
            <NavButton strong={false} disabled={slow} onClick={goBack}>
              {secondary.label}
            </NavButton>
          )}
          <NavButton
            busy={busy}
            disabled={disabled}
            tour={tour}
            onClick={() => submitter.current?.form?.requestSubmit(submitter.current)}
          >
            {label}
          </NavButton>
        </>,
        live,
      )}
      {error &&
        notice?.isConnected &&
        createPortal(
          <p role="alert" className="text-[15px] text-destructive">
            {error}
          </p>,
          notice,
        )}
    </>
  );
}

/** A setting that applies at once. */
export function SwitchRow({
  id,
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  title: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex min-h-16 cursor-pointer items-center gap-3 px-4 py-3">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{title}</span>
        {hint && <span className="block text-[13px] text-muted-foreground">{hint}</span>}
      </span>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

export function RoleChips({
  roles,
  value,
  onChange,
  label,
}: {
  roles: Role[];
  value: string[];
  onChange: (value: string[]) => void;
  label: string;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
      <legend className="sr-only">{label}</legend>
      {roles.map((role) => {
        const on = value.includes(role.key);
        return (
          <button
            key={role.key}
            type="button"
            aria-pressed={on}
            onClick={() =>
              onChange(on ? value.filter((key) => key !== role.key) : [...value, role.key])
            }
            className={cn(
              "min-h-11 rounded-full px-4 text-sm transition-colors",
              on ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-muted",
            )}
          >
            {role.label}
            <span
              className={cn(
                "ml-1.5 font-mono text-xs",
                on ? "opacity-70" : "text-muted-foreground",
              )}
            >
              {role.key}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

/** One choice among a few, as large tappable rows (access mode, protocol). */
export function ChoiceList<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T;
  options: { value: T; label: string; hint?: string; icon?: LucideIcon }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" className="grid gap-2">
      {options.map((option) => {
        const Icon = option.icon;
        const on = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              "flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl px-4 py-3 transition-colors focus-inset-within",
              on ? "bg-accent text-accent-foreground" : "bg-card hover:bg-muted",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={on}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {Icon && <Icon className="size-5 shrink-0" aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">{option.label}</span>
              {option.hint && (
                <span className="block text-[13px] text-muted-foreground">{option.hint}</span>
              )}
            </span>
            <span
              aria-hidden
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full border-2",
                on ? "border-primary" : "border-border",
              )}
            >
              {on && <span className="size-2.5 rounded-full bg-primary" />}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** A labelled control; the explanation sits behind an ⓘ next to the label. */
export function Field({
  id,
  label,
  info,
  children,
}: {
  id?: string;
  label: string;
  info?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <div className="min-h-6 text-[13px] leading-6">
        <Label htmlFor={id} className="inline text-[13px] leading-6 text-muted-foreground">
          {label}
        </Label>
        {info && <InfoTip label={label}>{info}</InfoTip>}
      </div>
      {children}
    </div>
  );
}

/** Large inputs for settings pages. */
export const settingsInput = "h-12 rounded-xl bg-card text-[15px]";

import { Check, ChevronsUpDown, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Section, insetControl, useInGroup } from "./list.js";
import { cn } from "./lib/utils.js";
import { useRowFade } from "./lib/group-context.js";

const rowClass =
  "flex w-full cursor-pointer items-center gap-3 pr-4 pl-4 text-left transition-colors hover:bg-muted/50 focus-inset-row-within has-focus-visible:bg-muted/70";
const disabledClass = "cursor-default opacity-50 hover:bg-transparent";
const bodyClass =
  "flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2.5 [li+li_&]:border-t [li+li_&]:border-border/80";

function Body({
  icon: Icon,
  label,
  detail,
  on,
}: {
  icon?: LucideIcon;
  label: ReactNode;
  detail?: ReactNode;
  on: boolean;
}) {
  return (
    <>
      {Icon && (
        <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted text-foreground/75">
          <Icon className="size-[18px]" aria-hidden />
        </span>
      )}
      <span className={bodyClass}>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] break-words">{label}</span>
          {detail && (
            <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
        <Check
          className={cn("size-5 shrink-0 text-link", !on && "invisible")}
          aria-hidden
          strokeWidth={2.5}
        />
      </span>
    </>
  );
}

export type Choice<T extends string> = {
  value: T;
  label: ReactNode;
  /** A few words under the label. */
  hint?: ReactNode;
  icon?: LucideIcon;
  disabled?: boolean;
};

/**
 * Rows are `li`s of an Section's list. Outside a group (a wizard step that forgot one) they
 * bring their own, so they never fall into a bare list with bullets.
 */
function Grouped({ label, children }: { label?: string; children: ReactNode }) {
  if (useInGroup()) return children;
  return <Section label={label}>{children}</Section>;
}

/**
 * Choice rows (docs/UI-PATTERNS.md §3): one choice among a few, as rows of an Section with a
 * check mark on the chosen one (iOS style). Inside an `Section` they are its rows; on their
 * own they make a group of their own (`label` names it).
 */
export function ChoiceRows<T extends string>({
  name,
  value,
  options,
  onChange,
  label,
}: {
  name: string;
  value: T;
  options: Choice<T>[];
  onChange: (value: T) => void;
  /** The group's accessible name, when the rows are not inside an Section. */
  label?: string;
}) {
  const fade = useRowFade();
  const rows = options.map((option) => (
    <li key={option.value} className={fade}>
      <label className={cn(rowClass, option.disabled && disabledClass)}>
        <input
          type="radio"
          name={name}
          value={option.value}
          checked={option.value === value}
          disabled={option.disabled}
          onChange={() => onChange(option.value)}
          className="sr-only"
        />
        <Body
          icon={option.icon}
          label={option.label}
          detail={option.hint}
          on={option.value === value}
        />
      </label>
    </li>
  ));
  return <Grouped label={label}>{rows}</Grouped>;
}

/** Several choices (roles): each row toggles, a check mark on the chosen ones. */
export function CheckRows({
  options,
  value,
  onChange,
  label,
}: {
  options: {
    key: string;
    label: ReactNode;
    hint?: ReactNode;
    icon?: LucideIcon;
    disabled?: boolean;
  }[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  /** The group's accessible name, when the rows are not inside an Section. */
  label?: string;
}) {
  const fade = useRowFade();
  const rows = options.map((option) => {
    const on = value.includes(option.key);
    return (
      <li key={option.key} className={fade}>
        <label className={cn(rowClass, option.disabled && disabledClass)}>
          <input
            type="checkbox"
            checked={on}
            disabled={option.disabled}
            onChange={() =>
              onChange(on ? value.filter((key) => key !== option.key) : [...value, option.key])
            }
            className="sr-only"
          />
          <Body icon={option.icon} label={option.label} detail={option.hint} on={on} />
        </label>
      </li>
    );
  });
  return <Grouped label={label}>{rows}</Grouped>;
}

/** A native picker inside a FieldRow: no frame, an up-down chevron at the row's end. */
export function InsetSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <span className="relative flex items-center">
      <select
        {...props}
        className={cn(insetControl, "cursor-pointer appearance-none pr-6", className)}
      >
        {children}
      </select>
      <ChevronsUpDown
        className="pointer-events-none absolute right-0 size-4 text-muted-foreground"
        aria-hidden
      />
    </span>
  );
}

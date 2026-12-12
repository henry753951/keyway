import { Ellipsis, Plus, type LucideIcon } from "lucide-react";
import { forwardRef, type ComponentProps, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "./dropdown-menu.js";
import { cn } from "./lib/utils.js";

/**
 * Page-level actions at the nav bar's trailing edge (DESIGN.md §7): icons in the accent tint, no
 * fill, no text. Pass them to `PageHeader`'s `actions`; it puts them in the phone's top bar and
 * at the end of the title's line on wider screens.
 *
 * - `NavAddButton`: ＋, named 「新增…」 for screen readers (`label`: 「新增應用」).
 * - `NavMoreMenu`: ⋯, a menu of the view's settings and rarer actions.
 *
 * The glyph is 22 px in a 36 px circle (pressed: a tint), and the tap area reaches 44 px.
 */
export const NavIconButton = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<"button">, "children"> & {
    icon: LucideIcon;
    /** The accessible name (the button shows only the icon). */
    label: string;
    /** A `data-tour` anchor. */
    tour?: string;
  }
>(function NavIconButton({ icon: Icon, label, tour, className, type = "button", ...props }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      data-tour={tour}
      {...props}
      className={cn(
        "relative grid size-9 shrink-0 place-items-center rounded-full text-link transition-colors",
        "before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 before:content-['']",
        "hover:bg-muted active:bg-muted/80 data-[state=open]:bg-muted",
        "focus-inset",
        "disabled:text-label-tertiary disabled:hover:bg-transparent",
        className,
      )}
    >
      <Icon className="size-[22px]" strokeWidth={2} aria-hidden />
    </button>
  );
});

/** ＋ at the nav bar's end. `label` names what it adds: 「新增應用」, 「新增公告」. */
export function NavAddButton({
  label = "新增…",
  onClick,
  disabled,
  tour,
  ...props
}: {
  label?: string;
  onClick: () => void;
  disabled?: boolean;
  tour?: string;
} & Pick<ComponentProps<"button">, "aria-haspopup" | "aria-expanded">) {
  return (
    <NavIconButton
      icon={Plus}
      label={label}
      onClick={onClick}
      disabled={disabled}
      tour={tour}
      {...props}
    />
  );
}

/**
 * ⋯ at the nav bar's end: a menu (`DropdownMenuItem`, `DropdownMenuCheckboxItem`…) of the view's
 * settings, such as 顯示最近使用, and rarer actions.
 */
export function NavMoreMenu({
  label = "更多選項",
  children,
  tour,
  contentClassName,
}: {
  label?: string;
  children: ReactNode;
  tour?: string;
  contentClassName?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <NavIconButton icon={Ellipsis} label={label} tour={tour} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn("w-56", contentClassName)}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

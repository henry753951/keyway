import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "radix-ui";
import { DelayedSpinner, useDelayedPending } from "@/components/loading";

const buttonVariants = cva(
  // Focus is drawn inside the button (focus-inset), never as a ring around it.
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-all outline-none focus-inset active:opacity-75 disabled:pointer-events-none disabled:opacity-50 data-[pending]:pointer-events-none data-[pending]:opacity-60 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground focus-on-fill hover:bg-primary/90",
        destructive:
          "bg-destructive text-white focus-on-fill hover:bg-destructive/90 dark:bg-destructive/60",
        outline:
          "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 pointer-coarse:h-11 has-[>svg]:px-3",
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-md px-3 pointer-coarse:h-10 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9 pointer-coarse:size-11",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 pointer-coarse:size-10",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as Promise<unknown> | undefined)?.then === "function";
}

/**
 * A button. `pending` marks an action in progress: a second press is refused at once, and the
 * spinner (and the greyed look) appear only if the action lasts past 300 ms. An `onClick` that
 * returns a promise makes the button pending until it settles, the same way.
 */
function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  pending = false,
  onClick,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    pending?: boolean;
  }) {
  const running = React.useRef(false);
  const [waiting, setWaiting] = React.useState(false);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const busy = pending || waiting;
  const visuallyBusy = useDelayedPending(busy);
  const Comp = asChild ? Slot.Root : "button";

  function click(event: React.MouseEvent<HTMLButtonElement>) {
    // Pending: no second action. A submit button's click is what submits its form.
    if (busy || running.current) {
      event.preventDefault();
      return;
    }
    const result: unknown = onClick?.(event);
    if (!isPromise(result)) return;
    running.current = true;
    setWaiting(true);
    void result.finally(() => {
      running.current = false;
      if (mounted.current) setWaiting(false);
    });
  }

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-pending={visuallyBusy || undefined}
      aria-busy={busy || undefined}
      aria-disabled={busy || props["aria-disabled"] || undefined}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
      onClick={click}
    >
      {asChild ? (
        children
      ) : (
        <>
          <DelayedSpinner pending={busy} />
          {children}
        </>
      )}
    </Comp>
  );
}

export { Button, buttonVariants };

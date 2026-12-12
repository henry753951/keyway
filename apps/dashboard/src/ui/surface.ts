import { useRef } from "react";

/**
 * The floating surfaces' shared look (2026-12-06, after the website's workspace dialogs): no
 * outline borders, a soft large radius and a layered shadow. Dialogs, sheets, popovers, menus
 * and selects read these, so every overlay in Portal changes together.
 */

/** A popover or menu: white card, layered shadow, a hairline ring only for contrast. */
export const floatingSurface =
  "rounded-[14px] bg-popover text-popover-foreground shadow-(--shadow-float) ring-1 ring-foreground/[0.06] outline-none";

/** Open and close motion for popovers and menus; reduced motion keeps only the fade. */
export const floatingMotion =
  "origin-(--radix-popper-transform-origin) duration-150 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.97] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 motion-reduce:data-[state=open]:zoom-in-100 motion-reduce:data-[state=closed]:zoom-out-100 motion-reduce:data-[side]:slide-in-from-top-0 motion-reduce:data-[side]:slide-in-from-left-0";

/** A menu or list item inside a floating surface. */
export const floatingItem =
  "relative flex cursor-default items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-[15px] outline-hidden select-none pointer-fine:py-1.5 pointer-fine:text-sm focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

/** The ✕ of a dialog or sheet: a quiet round button, 32 px drawn, 44 px to tap. */
export const overlayClose =
  "absolute top-3.5 right-3.5 z-10 grid size-8 place-items-center rounded-full bg-muted/80 text-muted-foreground transition-colors before:absolute before:inset-[-6px] before:content-[''] hover:bg-muted hover:text-foreground focus-inset disabled:pointer-events-none [&_svg]:size-4";

/**
 * Focus goes back to what opened a dialog or sheet when it closes. Radix returns it to a
 * `Trigger`, but most Portal sheets open from state (a row's button), which left focus on
 * <body>: Tab then started at the top of the page. `onOpen` runs before focus moves in.
 */
let lastMenu: { trigger: HTMLElement; at: number } | null = null;
/** A menu's trigger, so a dialog opened from one of its items returns there (the item is gone). */
export function rememberMenuTrigger(trigger: HTMLElement) {
  lastMenu = { trigger, at: Date.now() };
}

export function useReturnFocus() {
  const opener = useRef<Element | null>(null);
  return {
    onOpen: () => {
      const active = document.activeElement;
      // From a menu item (or just after one closed, focus on <body>): its menu's trigger.
      const fromMenu =
        lastMenu !== null &&
        (active?.closest('[role="menu"]') ||
          (active === document.body && Date.now() - lastMenu.at < 5_000));
      opener.current = fromMenu && lastMenu ? lastMenu.trigger : active;
    },
    onClose: (event: Event) => {
      const target = opener.current;
      opener.current = null;
      if (target instanceof HTMLElement && target.isConnected && target !== document.body) {
        event.preventDefault();
        target.focus({ preventScroll: true });
      }
    },
  };
}

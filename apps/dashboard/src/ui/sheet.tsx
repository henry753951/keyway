"use client";

import * as React from "react";
import { useKeyboardViewport } from "./hooks/use-keyboard-viewport.js";
import { keyboardTransition } from "./lib/keyboard-viewport.js";
import { cn } from "./lib/utils.js";
import { fromTourNote } from "./lib/outside.js";
import { XIcon } from "lucide-react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { overlayClose, useReturnFocus } from "./surface.js";

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      // The shared tint and fade (styles/dialog.css).
      className={cn("dialog-overlay fixed inset-0 z-50", className)}
      {...props}
    />
  );
}

/**
 * Sheets sit on the visible screen: above a software keyboard (and its accessory bar), never
 * taller than what is left, easing with the keyboard (lib/keyboard-viewport, keyboard.css).
 * `avoidKeyboard={false}` keeps a sheet still instead (styles/dialog.css).
 * A bottom sheet's height cap is `--sheet-max` (default 92dvh); its content scrolls inside.
 *
 * The look is the shared floating surface (2026-12-06): no outline borders, a large radius and
 * a layered shadow. `"center"` is a card in the middle of the visible screen (a short task on
 * a tablet or desktop; styles/dialog.css `.sheet-center`); a bottom sheet has rounded top
 * corners; a side sheet floats inside the window's edge.
 */
const keyboardEase = keyboardTransition("top, bottom, max-height, padding-bottom");

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  avoidKeyboard = true,
  style,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left" | "center";
  showCloseButton?: boolean;
  /** As on `DialogContent`: false keeps the sheet still while a software keyboard is up. */
  avoidKeyboard?: boolean;
}) {
  useKeyboardViewport();
  const returnFocus = useReturnFocus();
  if (side === "center")
    return (
      <SheetPortal>
        <SheetOverlay />
        <SheetPrimitive.Content
          data-slot="sheet-content"
          data-keyboard-avoid={avoidKeyboard ? undefined : "off"}
          className={cn("sheet-center flex flex-col", className)}
          style={style}
          {...props}
          onCloseAutoFocus={(event) => {
            returnFocus.onClose(event);
            props.onCloseAutoFocus?.(event);
          }}
          onOpenAutoFocus={(event) => {
            returnFocus.onOpen();
            props.onOpenAutoFocus?.(event);
          }}
          onInteractOutside={(event) => {
            if (fromTourNote(event.target)) event.preventDefault();
            props.onInteractOutside?.(event);
          }}
        >
          {children}
          {showCloseButton && (
            <SheetPrimitive.Close className={overlayClose}>
              <XIcon />
              <span className="sr-only">關閉</span>
            </SheetPrimitive.Close>
          )}
        </SheetPrimitive.Content>
      </SheetPortal>
    );
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        data-keyboard-avoid={avoidKeyboard ? undefined : "off"}
        className={cn(
          "fixed z-50 flex flex-col gap-4 bg-background outline-none ease-[cubic-bezier(0.32,0.72,0,1)] data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=closed]:ease-in data-[state=open]:animate-in data-[state=open]:duration-300 motion-reduce:data-[state=closed]:slide-out-to-bottom-0 motion-reduce:data-[state=open]:slide-in-from-bottom-0 motion-reduce:data-[state=closed]:fade-out-0 motion-reduce:data-[state=open]:fade-in-0",
          (side === "right" || side === "left") &&
            "top-[calc(var(--dialog-viewport-top,0px)+0.5rem)] bottom-[calc(var(--dialog-viewport-bottom,0px)+0.5rem)] w-[calc(100%-1rem)] rounded-[22px] shadow-[0_1px_2px_rgb(20_24_18/0.06),0_24px_64px_-24px_rgb(20_24_18/0.38)] sm:max-w-sm motion-reduce:data-[state=closed]:slide-out-to-right-0 motion-reduce:data-[state=open]:slide-in-from-right-0 motion-reduce:data-[state=closed]:slide-out-to-left-0 motion-reduce:data-[state=open]:slide-in-from-left-0",
          side === "right" &&
            "right-2 data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
          side === "left" &&
            "left-2 data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
          side === "top" &&
            "inset-x-0 top-[var(--dialog-viewport-top,0px)] h-auto max-h-[min(var(--sheet-max,92dvh),var(--dialog-viewport-height,100dvh))] rounded-b-[28px] shadow-[0_16px_48px_-24px_rgb(20_24_18/0.32)] data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
          side === "bottom" &&
            // The home indicator's inset, unless the keyboard already covers it.
            "inset-x-0 bottom-[var(--dialog-viewport-bottom,0px)] h-auto max-h-[min(var(--sheet-max,92dvh),calc(var(--dialog-viewport-height,100dvh)-max(8px,env(safe-area-inset-top))))] rounded-t-[28px] pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--dialog-viewport-bottom,0px)))] shadow-[0_-16px_48px_-24px_rgb(20_24_18/0.32)] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
          className,
        )}
        style={{ ...keyboardEase, ...style }}
        {...props}
        onCloseAutoFocus={(event) => {
          returnFocus.onClose(event);
          props.onCloseAutoFocus?.(event);
        }}
        onOpenAutoFocus={(event) => {
          returnFocus.onOpen();
          props.onOpenAutoFocus?.(event);
        }}
        onInteractOutside={(event) => {
          // Using a tour's note is not a click outside the panel.
          if (fromTourNote(event.target)) event.preventDefault();
          props.onInteractOutside?.(event);
        }}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close className={overlayClose}>
            <XIcon />
            <span className="sr-only">關閉</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1.5 p-4", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("text-[17px] leading-snug font-semibold text-foreground", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-[13px] leading-[1.45] text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};

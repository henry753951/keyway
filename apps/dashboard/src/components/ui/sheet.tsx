"use client";

import * as React from "react";
import { useKeyboardViewport } from "@/hooks/use-keyboard-viewport";
import { keyboardTransition } from "@/lib/keyboard-viewport";
import { cn } from "@/lib/utils";
import { XIcon } from "lucide-react";
import { Dialog as SheetPrimitive } from "radix-ui";
import { overlayClose, useReturnFocus } from "./surface";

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
      className={cn("dialog-overlay fixed inset-0 z-50", className)}
      {...props}
    />
  );
}

/**
 * Sheets sit on the visible screen: above a software keyboard (and its accessory bar), never
 * taller than what is left, easing with the keyboard (lib/keyboard-viewport, keyboard.css).
 * A side sheet floats inside the window edge with the shared floating surface; a bottom sheet
 * is rounded at the top and capped at `--sheet-max` (default 92dvh), its content scrolls inside.
 *
 * `avoidKeyboard` (default on): off, the sheet keeps its place on the full screen.
 */
const keyboardEase = keyboardTransition("top, bottom, max-height, padding-bottom");

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  avoidKeyboard = true,
  style,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left";
  showCloseButton?: boolean;
  avoidKeyboard?: boolean;
}) {
  useKeyboardViewport();
  const returnFocus = useReturnFocus();
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        data-keyboard-avoid={avoidKeyboard ? undefined : "off"}
        className={cn(
          "fixed z-50 flex flex-col gap-4 bg-popover text-popover-foreground shadow-float ease-in-out outline-none data-[state=closed]:animate-out data-[state=closed]:duration-300 data-[state=open]:animate-in data-[state=open]:duration-500",
          (side === "right" || side === "left") &&
            "top-[calc(var(--dialog-viewport-top,0px)+0.5rem)] bottom-[calc(var(--dialog-viewport-bottom,0px)+0.5rem)] w-[calc(100%-1rem)] rounded-[22px] sm:max-w-sm",
          side === "right" &&
            "right-2 data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
          side === "left" &&
            "left-2 data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
          side === "top" &&
            "inset-x-0 top-[var(--dialog-viewport-top,0px)] h-auto max-h-[min(var(--sheet-max,92dvh),var(--dialog-viewport-height,100dvh))] rounded-b-[22px] data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
          side === "bottom" &&
            // The home indicator's inset, unless the keyboard already covers it.
            "inset-x-0 bottom-[var(--dialog-viewport-bottom,0px)] h-auto max-h-[min(var(--sheet-max,92dvh),calc(var(--dialog-viewport-height,100dvh)-max(8px,env(safe-area-inset-top))))] rounded-t-[28px] pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--dialog-viewport-bottom,0px)))] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
          className,
        )}
        style={{ ...keyboardEase, ...style }}
        {...props}
        onOpenAutoFocus={(event) => {
          returnFocus.onOpen();
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          returnFocus.onClose(event);
          onCloseAutoFocus?.(event);
        }}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close data-slot="sheet-close-button" className={overlayClose}>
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
      className={cn("font-semibold text-foreground", className)}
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
      className={cn("text-sm text-muted-foreground", className)}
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

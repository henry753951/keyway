import * as React from "react";
import { useKeyboardViewport } from "./hooks/use-keyboard-viewport.js";
import { keyboardTransition } from "./lib/keyboard-viewport.js";
import { cn } from "./lib/utils.js";
import { fromTourNote } from "./lib/outside.js";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { overlayClose, useReturnFocus } from "./surface.js";

import { Button } from "./button.js";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  surface = "classic",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay> & { surface?: DialogSurface }) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      // One tint and fade for every dialog (styles/dialog.css).
      data-surface={surface}
      className={cn("dialog-overlay fixed inset-0 z-50", className)}
      {...props}
    />
  );
}

/**
 * "adaptive" is the shared dialog surface (styles/dialog.css): a borderless centred card on
 * desktop and a bottom sheet on phones. "classic" stays a centred card on every screen, for
 * previews and pickers that size themselves; it has the same borderless look (2026-12-06).
 */
type DialogSurface = "classic" | "adaptive";

function DialogContent({
  className,
  children,
  showCloseButton = true,
  surface = "classic",
  avoidKeyboard = true,
  style,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  surface?: DialogSurface;
  /**
   * true (default): the surface rides on top of a software keyboard and shrinks to the space
   * left. false: it keeps its place and size, and the focused field scrolls into view inside
   * the surface's own scroll area (a tall, full-height task such as 新增應用).
   */
  avoidKeyboard?: boolean;
}) {
  // Tracks the visible screen (keyboard-viewport): the position, or only the field reveal.
  useKeyboardViewport();
  const returnFocus = useReturnFocus();
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay surface={surface} />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-keyboard-avoid={avoidKeyboard ? undefined : "off"}
        className={cn(
          surface === "adaptive"
            ? "dialog-surface"
            : "fixed top-[calc(var(--dialog-viewport-top,0px)+var(--dialog-viewport-height,100dvh)/2)] left-[50%] z-50 grid max-h-[calc(var(--dialog-viewport-height,100dvh)-2rem)] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto overscroll-contain rounded-[22px] bg-background p-6 shadow-[0_1px_2px_rgb(20_24_18/0.06),0_24px_64px_-24px_rgb(20_24_18/0.38)] duration-200 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.96] motion-reduce:data-[state=closed]:zoom-out-100 motion-reduce:data-[state=open]:zoom-in-100 sm:max-w-lg",
          className,
        )}
        style={
          surface === "adaptive" ? style : { ...keyboardTransition("top, max-height"), ...style }
        }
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
          <DialogPrimitive.Close data-slot="dialog-close" className={overlayClose}>
            <XIcon />
            <span className="sr-only">關閉</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("grid gap-1.5 pr-8 text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      // Cancel first, the action last: stacked on phones the action sits under the thumb.
      className={cn(
        "flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:justify-end [&>button]:h-11 [&>button]:rounded-full max-sm:[&>button]:w-full sm:[&>button]:min-w-24 sm:[&>button]:px-5",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="ghost">關閉</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-[17px] leading-snug font-semibold", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-[15px] leading-relaxed text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};

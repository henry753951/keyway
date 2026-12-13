import { OverlayContent } from "./overlay-session.js";
import { useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { InfoTip } from "./info-tip.js";
import { Button } from "./button.js";
import { useDelayedPending } from "./loading.js";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "./sheet.js";

const wide = "(min-width: 640px)";
function subscribe(change: () => void) {
  const query = window.matchMedia(wide);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
/**
 * A card in the middle of the screen on tablets and desktops (2026-12-06: the side drawer read
 * as dated), a bottom sheet on phones.
 */
export function useSheetSide(): "center" | "bottom" {
  return useSyncExternalStore(
    subscribe,
    () => (window.matchMedia(wide).matches ? "center" : "bottom"),
    () => "center",
  );
}

/**
 * A short task on top of the page: edit a few fields, review something, then act. It closes
 * with ✕ or 取消 only, never by a stray tap outside, so typed input is not lost.
 */
export function EditSheet({
  open,
  onOpenChange,
  onAfterClose,
  title,
  info,
  description,
  children,
  submitLabel,
  busy = false,
  disabled = false,
  error,
  onSubmit,
  footer,
  tour,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAfterClose?: () => void;
  title: string;
  info?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Without it the sheet has no primary action (custom `footer`, or read-only). */
  submitLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
  onSubmit?: () => void;
  footer?: ReactNode;
  /** A `data-tour` anchor on the sheet (a tour waits for it to open and close). */
  tour?: string;
}) {
  const side = useSheetSide();
  const slow = useDelayedPending(busy);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && !disabled) onSubmit?.();
  }
  return (
    <Sheet open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetContent
        onCloseAutoFocus={() => onAfterClose?.()}
        side={side}
        data-tour={tour}
        onInteractOutside={(event) => event.preventDefault()}
        className="gap-0"
      >
        <OverlayContent open={open}>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <SheetHeader className="gap-1 px-5 pt-5 pb-3 sm:px-6 sm:pt-6">
              {side === "bottom" && (
                <span
                  aria-hidden
                  className="absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-muted"
                />
              )}
              <SheetTitle className="pr-10 text-[19px] leading-snug">
                {title}
                {info && <InfoTip label={title}>{info}</InfoTip>}
              </SheetTitle>
              {description ? (
                <SheetDescription className="pr-10">{description}</SheetDescription>
              ) : (
                <SheetDescription className="sr-only">{title}</SheetDescription>
              )}
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-5 sm:px-6">
              {children}
            </div>
            {(submitLabel || footer || error) && (
              <SheetFooter className="gap-3 px-5 pt-2 pb-4 sm:px-6 sm:pb-5">
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                {footer ?? (
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-11 rounded-full"
                      disabled={slow}
                      onClick={() => {
                        if (!busy) onOpenChange(false);
                      }}
                    >
                      取消
                    </Button>
                    {submitLabel && (
                      <Button
                        type="submit"
                        className="h-11 min-w-28 rounded-full"
                        pending={busy}
                        disabled={disabled}
                      >
                        {submitLabel}
                      </Button>
                    )}
                  </div>
                )}
              </SheetFooter>
            )}
          </form>
        </OverlayContent>
      </SheetContent>
    </Sheet>
  );
}

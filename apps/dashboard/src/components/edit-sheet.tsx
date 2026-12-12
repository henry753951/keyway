import type { FormEvent, ReactNode } from "react";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * A short task on top of the page: edit a few fields, review something, then act. One floating
 * card: centred from 640 px, a bottom sheet on phones (the shared adaptive dialog surface). It
 * closes with ✕ or 取消 only, never by a stray tap outside, so typed input is not lost.
 */
export function EditSheet({
  open,
  onOpenChange,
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
  avoidKeyboard = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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
  /** On (default): the card stays above a software keyboard. */
  avoidKeyboard?: boolean;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && !disabled) onSubmit?.();
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        surface="adaptive"
        avoidKeyboard={avoidKeyboard}
        onInteractOutside={(event) => event.preventDefault()}
        className={cn("gap-0 p-0", "sm:max-w-[640px]")}
      >
        <form onSubmit={submit} className="flex min-h-0 flex-col">
          <DialogHeader className="px-6 pt-6 pb-3">
            <DialogTitle className="text-[19px]">
              {title}
              {info && <InfoTip label={title}>{info}</InfoTip>}
            </DialogTitle>
            {description ? (
              <DialogDescription className="text-[13px]">{description}</DialogDescription>
            ) : (
              <DialogDescription className="sr-only">{title}</DialogDescription>
            )}
          </DialogHeader>
          <div className="min-h-0 flex-1 px-6 pt-1 pb-5">{children}</div>
          {(submitLabel || footer || error) && (
            <div className="border-t border-border px-6 py-4">
              {error && (
                <p role="alert" className="mb-3 text-sm text-destructive">
                  {error}
                </p>
              )}
              {footer ?? (
                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => onOpenChange(false)}
                  >
                    取消
                  </Button>
                  {submitLabel && (
                    <Button type="submit" pending={busy} disabled={disabled} className="min-w-28">
                      {submitLabel}
                    </Button>
                  )}
                </DialogFooter>
              )}
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

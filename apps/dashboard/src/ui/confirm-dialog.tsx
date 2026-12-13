import { OverlayContent } from "./overlay-session.js";
import type { ReactNode } from "react";
import { DelayedSpinner, useDelayedPending } from "./loading.js";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog.js";

/**
 * The one confirmation used across the dashboard (friction level "confirm"; see README
 * "Confirmations"). The title states the consequence, the description adds one sentence, and
 * the action is named by its verb. Focus starts on Cancel; the dialog stays open while the
 * action runs so its result can be read.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel = "取消",
  destructive,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
}) {
  // Presses stop at once; the dimmed cancel and the spinner wait for a slow action (§6.1).
  const pending = Boolean(busy);
  const slow = useDelayedPending(pending);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogContent>
        <OverlayContent open={open}>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
          </AlertDialogHeader>
          {children}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={slow}>{cancelLabel}</AlertDialogCancel>
            <AlertDialogAction
              variant={destructive ? "destructive" : "default"}
              aria-disabled={pending || undefined}
              aria-busy={pending || undefined}
              onClick={(event) => {
                event.preventDefault();
                if (!pending) onConfirm();
              }}
            >
              <DelayedSpinner pending={pending} />
              {confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </OverlayContent>
      </AlertDialogContent>
    </AlertDialog>
  );
}

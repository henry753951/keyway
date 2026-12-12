import { useRef, type PointerEvent, type MouseEvent } from "react";

/** How long a press must hold before it counts as a long press (iOS uses about half a second). */
export const LONG_PRESS_MS = 500;

/**
 * A press-and-hold on a button, timed with pointer events. When it fires, the click that follows
 * the release is swallowed, so holding never also taps. Use on a button, never a link: iOS would
 * open the link preview. Pair with `select-none [-webkit-touch-callout:none]` on the element.
 */
export function useLongPress(onLongPress: () => void, delay = LONG_PRESS_MS) {
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const cancel = () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0) return;
      fired.current = false;
      cancel();
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        fired.current = true;
        onLongPress();
      }, delay);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    // No iOS callout or context menu over a held button.
    onContextMenu(event: MouseEvent<HTMLElement>) {
      event.preventDefault();
    },
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (!fired.current) return;
      fired.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

import { useEffect } from "react";
import { retainKeyboardViewport } from "../lib/keyboard-viewport.js";

/**
 * Keeps `--dialog-viewport-top|height|bottom` on <html> current while `active` (see
 * lib/keyboard-viewport). The app (main.tsx) keeps it on for every sheet and dialog; a primitive
 * calls it too so it also works when rendered on its own.
 */
export function useKeyboardViewport(active = true) {
  useEffect(() => (active ? retainKeyboardViewport() : undefined), [active]);
}

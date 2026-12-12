import { isStandalone } from "./display-mode";

/**
 * Installed as an app (home-screen / standalone), Keyway behaves like a native app:
 * no pinch or double-tap zoom and no auto-zoom into small inputs. In a normal browser tab
 * zoom stays available, as accessibility expects of a web page.
 * Returns a cleanup that restores the page.
 */
export function lockZoomWhenInstalled(): () => void {
  const standalone = isStandalone();
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!standalone || !viewport) return () => {};
  const original = viewport.content;
  viewport.content = `${original}, maximum-scale=1, user-scalable=no`;
  // iOS ignores user-scalable for pinches in some versions; its gesture events still cancel.
  const block = (event: Event) => event.preventDefault();
  for (const type of ["gesturestart", "gesturechange"])
    document.addEventListener(type, block, { passive: false });
  document.documentElement.dataset.installed = "true";
  return () => {
    viewport.content = original;
    for (const type of ["gesturestart", "gesturechange"]) document.removeEventListener(type, block);
    delete document.documentElement.dataset.installed;
  };
}

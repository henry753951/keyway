import { SCROLL_ROOT_ID } from "@/lib/scroll-root";

/**
 * Scroll positions per history entry: the shell's content area (`#app-scroll`, as "root") and
 * every inner scroller marked `data-scroll-memory="<name>"` (a pane's list). Positions are taken
 * as the person scrolls; going back to an entry puts each scroller where it was.
 *
 * A page that is still loading is shorter than it was: the position is set again on each frame
 * until the content can hold it and has stopped growing, so neither a lazy chunk nor a list that
 * arrives after back makes it jump. Any touch, wheel, pointer or key from the person ends that
 * at once.
 */

const STORE_KEY = "keyway:scroll";
const ROOT = "root";
/** At least this long, the position is held while late content settles. */
const SETTLE_MS = 400;
/** Never longer than this (a page that cannot reach the position, e.g. a list that shrank). */
const GIVE_UP_MS = 3000;
const MAX_ENTRIES = 60;

type Positions = Record<string, number>;
let saved = new Map<string, Positions>();
let currentKey: () => string = () => "";
let stopRestore: (() => void) | null = null;

function load() {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "[]");
    if (Array.isArray(value)) saved = new Map(value as [string, Positions][]);
  } catch {
    saved = new Map();
  }
}
function persist() {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify([...saved].slice(-MAX_ENTRIES)));
  } catch {
    // Blocked storage: positions still last for this page load.
  }
}

const nameOf = (element: Element): string | null =>
  element.id === SCROLL_ROOT_ID ? ROOT : element.getAttribute("data-scroll-memory");

function scrollers(): Map<string, Element> {
  const found = new Map<string, Element>();
  const root = document.getElementById(SCROLL_ROOT_ID);
  if (root) found.set(ROOT, root);
  for (const element of document.querySelectorAll("[data-scroll-memory]"))
    found.set(element.getAttribute("data-scroll-memory")!, element);
  return found;
}

function record(key: string, name: string, top: number) {
  if (!key) return;
  const positions = saved.get(key) ?? {};
  positions[name] = Math.round(top);
  saved.delete(key);
  saved.set(key, positions);
  while (saved.size > MAX_ENTRIES) saved.delete(saved.keys().next().value!);
}

/** Keeps every scroller's position for the entry it belongs to. */
export function startScrollMemory(entryKey: () => string) {
  currentKey = entryKey;
  load();
  // Scroll events do not bubble; capturing on the document sees every scroller's.
  document.addEventListener(
    "scroll",
    (event) => {
      // A restore in progress owns the positions until it ends.
      if (stopRestore || !(event.target instanceof Element)) return;
      const name = nameOf(event.target);
      if (name) record(currentKey(), name, event.target.scrollTop);
    },
    { capture: true, passive: true },
  );
  window.addEventListener("pagehide", persist);
}

/** Takes the positions of the page that is leaving, before the next one renders. */
export function saveScroll(key: string) {
  stopRestore?.();
  for (const [name, element] of scrollers()) record(key, name, element.scrollTop);
  persist();
}

export function forgetScroll(key: string) {
  stopRestore?.();
  saved.delete(key);
}

/**
 * Puts the entry's scrollers back where they were (the root at the top when nothing was kept),
 * holding each position until the page can show it and has settled.
 */
export function restoreScroll(key: string) {
  stopRestore?.();
  const target: Positions = { [ROOT]: 0, ...saved.get(key) };
  const started = performance.now();
  let settledAt = started + SETTLE_MS;
  const heights = new Map<string, number>();
  let frame = 0;

  const apply = () => {
    const now = performance.now();
    const found = scrollers();
    // The shell is not there yet (a reload still signing in): wait for it.
    if (!found.has(ROOT)) settledAt = Math.max(settledAt, now + SETTLE_MS / 2);
    for (const [name, element] of found) {
      const top = target[name];
      if (top === undefined) continue;
      const height = element.scrollHeight;
      // Still growing, or not tall enough yet: keep holding a little longer.
      if (heights.get(name) !== height || height - element.clientHeight < top)
        settledAt = Math.max(settledAt, now + SETTLE_MS / 2);
      heights.set(name, height);
      if (Math.abs(element.scrollTop - top) > 1) element.scrollTop = top;
    }
    if (now >= settledAt || now - started > GIVE_UP_MS) return stop();
    frame = requestAnimationFrame(apply);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of interrupts) window.removeEventListener(type, stop, true);
    if (stopRestore === stop) stopRestore = null;
    for (const [name, element] of scrollers()) record(key, name, element.scrollTop);
  };
  const interrupts = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  for (const type of interrupts)
    window.addEventListener(type, stop, { capture: true, passive: true });
  stopRestore = stop;
  // The app renders the entry's page in the same task as popstate (React flushes it at once);
  // a frame later it is laid out but not yet painted.
  frame = requestAnimationFrame(apply);
}

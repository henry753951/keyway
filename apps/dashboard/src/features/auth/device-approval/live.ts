import { openApprovalRequests } from "./api";

export type LiveEvent = { type: "request" | "closed"; id: string };
const POLL_MS = 15_000;

/** Foreground only. A push wakes a read; only the server decides what this session may see. */
export function subscribe(handler: (event: LiveEvent) => void) {
  let known = new Set<string>();
  let timer: number | undefined;
  let active: AbortController | null = null;
  let stopped = false;
  let again = false;
  const visible = () => !stopped && document.visibilityState === "visible";

  async function poll() {
    window.clearTimeout(timer);
    if (!visible()) {
      again = false;
      active?.abort();
      return;
    }
    if (active) {
      again = true;
      return;
    }
    const controller = new AbortController();
    active = controller;
    try {
      const requests = await openApprovalRequests(controller.signal);
      if (!visible() || controller.signal.aborted) return;
      const open = new Set(requests.map((item) => item.id));
      for (const id of known) if (!open.has(id)) handler({ type: "closed", id });
      for (const id of open) if (!known.has(id)) handler({ type: "request", id });
      known = open;
    } catch {
      // A failed read never means another device dealt with a request.
    } finally {
      active = null;
      if (visible()) timer = window.setTimeout(wake, again ? 0 : POLL_MS);
      again = false;
    }
  }

  const wake = () => void poll();
  const message = (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (!data || typeof data !== "object" || !("type" in data)) return;
    if (data.type === "keyway:sign-in-request" || data.type === "keyway:sign-in-closed") wake();
  };
  document.addEventListener("visibilitychange", wake);
  navigator.serviceWorker?.addEventListener("message", message);
  wake();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    active?.abort();
    document.removeEventListener("visibilitychange", wake);
    navigator.serviceWorker?.removeEventListener("message", message);
  };
}

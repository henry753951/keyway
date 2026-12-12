import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getMe, saveTabBar } from "@/api/client";
import type { Me, TabBar, TabBarUpdate } from "@/api/contract";
import { errorMessage } from "@/lib/errors";

const NONE: TabBar = { workspace: [], console: [] };

/**
 * The person's phone tab bar. GET /me carries it, and the dashboard renders only after /me, so the
 * bar is right from the first frame. A change shows at once and goes back if the save fails. A
 * sign-in reply has no tab bar, so /me is read once more then.
 */
export function useTabBar(me: Me) {
  const [state, setState] = useState<{ source: TabBar | undefined; bar: TabBar | undefined }>({
    source: me.tabBar,
    bar: me.tabBar,
  });
  // A newer /me (another device, a refresh) wins over the local copy.
  if (state.source !== me.tabBar) setState({ source: me.tabBar, bar: me.tabBar });

  useEffect(() => {
    if (me.tabBar) return;
    const controller = new AbortController();
    getMe(controller.signal)
      .then((fresh) => {
        if (fresh.id === me.id && fresh.tabBar)
          setState((current) => (current.bar ? current : { source: undefined, bar: fresh.tabBar }));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [me.id, me.tabBar]);

  const bar = state.bar ?? NONE;

  /** Saves one context's tabs; resolves false (and says so) when the save did not happen. */
  async function save(update: TabBarUpdate): Promise<boolean> {
    const previous = bar;
    const next = (current: TabBar): TabBar =>
      update.context === "console"
        ? { ...current, console: update.tabs }
        : { ...current, workspace: update.tabs };
    setState((current) => ({ ...current, bar: next(current.bar ?? NONE) }));
    try {
      const saved = await saveTabBar(update);
      setState((current) => ({ ...current, bar: saved }));
      return true;
    } catch (failure) {
      setState((current) => ({ ...current, bar: previous }));
      toast.error(errorMessage(failure, "無法儲存分頁列，請稍後再試。"));
      return false;
    }
  }

  return { bar, save };
}

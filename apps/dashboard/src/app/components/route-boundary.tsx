import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DelayedFallback } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { PageHeader } from "@/components/page-layout";
import { routeLabel, type RoutePath } from "../routes";
import { isChunkLoadError, recoverChunkLoad } from "@/lib/chunk-recovery";
import { reportRouteFailure } from "@/lib/route-diagnostics";

/**
 * A page's code still downloading: its real header at once, its shaped placeholder only after
 * 300 ms (DelayedFallback), so a fast load never shows one.
 */
export function RoutePending({ route }: { route: RoutePath }) {
  return (
    <div aria-busy="true">
      <PageHeader title={routeLabel(route)} />
      <output className="sr-only">讀取中</output>
      <DelayedFallback>
        <ListSkeleton rows={3} />
      </DelayedFallback>
    </div>
  );
}

/** A failed lazy import must leave the shell and its navigation usable. */
export class RouteBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error("Keyway route failed", error);
    reportRouteFailure(error);
    if (isChunkLoadError(error)) void recoverChunkLoad();
  }
  render() {
    return this.state.failed ? (
      <div role="alert" className="grid gap-3 rounded-2xl border border-border bg-card p-6">
        <p>此頁暫時無法載入，請重新載入後再試。</p>
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => window.location.reload()}
        >
          重新載入
        </Button>
      </div>
    ) : (
      this.props.children
    );
  }
}

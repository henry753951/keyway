import { useState } from "react";
import { Callout } from "@/ui/callout";
import { useTourActive } from "@/features/tours";
import { cardSnoozeMs, cardVisible, shortNames } from "./model";
import { openGettingStarted, remember } from "./store";
import { useGettingStarted } from "./use-getting-started";

/**
 * 完成設定（剩 N 項）: the home page's one card for everything 開始使用 still lists, once the
 * screen has been seen; it opens the screen. ✕ hides the card on this device for 7 days.
 */
export function useGettingStartedCallout() {
  const setup = useGettingStarted();
  const touring = useTourActive();
  // Read once per mount: the card does not appear or vanish while someone is looking at it.
  const [now] = useState(() => Date.now());
  if (touring || !cardVisible(setup.progress, setup.memory, now)) return null;
  return (
    <Callout
      key="getting-started"
      tone="brand"
      icon={<img src="/app/icon-192.png" alt="" className="size-10 rounded-xl" />}
      title={`完成設定（剩 ${setup.progress.left} 項）`}
      detail={setup.items
        .filter((item) => item.status !== "done" && item.status !== "unknown")
        .slice(0, 3)
        .map((item) => shortNames[item.id])
        .join("、")}
      onOpen={openGettingStarted}
      dismissLabel="7 天內不再顯示"
      onDismiss={() => {
        remember({ cardHiddenUntil: Date.now() + cardSnoozeMs });
        setup.record("dismissed");
      }}
    />
  );
}

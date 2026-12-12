import { m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { AppTile } from "@/components/app-tile";
import { getSignInDestination, signInDestinationIcon } from "@/api/client";

/**
 * Where this sign-in continues: Keyway itself without a `returnTo`; otherwise the app the
 * API names for it (with its icon), "lookup" while that is on its way, or "unnamed" when the
 * API cannot name it (unknown, disabled or too long to ask about).
 */
export type Destination =
  | { state: "home" }
  | { state: "lookup" }
  | { state: "app"; name: string; icon: string | null }
  | { state: "unnamed" };

export function useSignInDestination(returnTo: string | null): Destination {
  const [found, setFound] = useState<{ for: string; value: Destination } | null>(null);
  useEffect(() => {
    if (!returnTo) return;
    const controller = new AbortController();
    getSignInDestination(returnTo, controller.signal)
      .then((destination) =>
        setFound({
          for: returnTo,
          value: destination?.name
            ? {
                state: "app",
                name: destination.name,
                icon: destination.icon ? signInDestinationIcon(returnTo) : null,
              }
            : { state: "unnamed" },
        }),
      )
      .catch(() => {
        if (!controller.signal.aborted) setFound({ for: returnTo, value: { state: "unnamed" } });
      });
    return () => controller.abort();
  }, [returnTo]);
  if (!returnTo) return { state: "home" };
  return found?.for === returnTo ? found.value : { state: "lookup" };
}

/** The ceremony's last line: where the browser is going now. */
export function leavingFor(destination: Destination): string {
  if (destination.state === "app") return `正在前往 ${destination.name}…`;
  if (destination.state === "home") return "正在進入 Keyway…";
  return "正在返回應用…";
}

/**
 * One line under the heading that says where signing in leads. A named app shows as a soft
 * chip (its icon tile and name) after a muted「登入以繼續前往」; every state keeps the chip's
 * height, so the form does not move when the name arrives.
 */
export function DestinationLine({ destination }: { destination: Destination }) {
  const reduced = useReducedMotion() ?? false;
  const line = "mt-1.5 flex min-h-8 min-w-0 items-center text-sm text-muted-foreground";
  if (destination.state === "home") return <p className={line}>登入以前往 Keyway</p>;
  if (destination.state !== "app")
    return (
      <p className={line}>
        <span className={destination.state === "lookup" ? "invisible" : undefined}>
          登入後會返回原本的應用。
        </span>
      </p>
    );
  return (
    <m.p
      initial={reduced ? false : { opacity: 0, y: 2 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className={`${line} gap-2`}
    >
      <span className="shrink-0">登入以繼續前往</span>
      <span className="inline-flex h-8 min-w-0 items-center gap-2 rounded-full bg-card py-1 pr-3.5 pl-1 shadow-soft">
        <AppTile name={destination.name} source={destination.icon} className="size-6 text-[12px]" />
        <span className="truncate font-medium text-foreground">{destination.name}</span>
      </span>
    </m.p>
  );
}

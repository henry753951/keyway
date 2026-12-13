import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { getNotificationSettings, notificationSettingsKey } from "@/features/notifications/client";
import { currentSubscription, pushState } from "@/features/notifications/push";
import { isStandalone } from "@/lib/display-mode";
import { detectDevice, installStep, pushStep, type PushSupport } from "./model";
import { useSetupStore } from "./store";

/**
 * Push permission as it is now: re-read when the page comes back (the person changed it in the
 * browser's or the system's settings) and when the browser reports a change.
 */
function usePushSupport(): [PushSupport, () => void] {
  const [support, setSupport] = useState<PushSupport>(() => pushState());
  useEffect(() => {
    const update = () => setSupport(pushState());
    let active = true;
    let status: PermissionStatus | null = null;
    void navigator.permissions
      ?.query({ name: "notifications" })
      .then((result) => {
        if (!active) return;
        status = result;
        result.addEventListener("change", update);
      })
      .catch(() => undefined);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      active = false;
      status?.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, []);
  return [support, () => setSupport(pushState())];
}

/** This browser's push endpoint, re-read whenever the account's devices change. */
function useEndpointHere(revision: unknown): string | null | undefined {
  const [endpoint, setEndpoint] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    void currentSubscription()
      .then((subscription) => current && setEndpoint(subscription?.endpoint ?? null))
      .catch(() => current && setEndpoint(null));
    return () => {
      current = false;
    };
  }, [revision]);
  return endpoint;
}

/** What 開始使用 needs to know about this device. */
export function useDeviceSetup() {
  const store = useSetupStore();
  const device = useMemo(() => detectDevice(navigator.userAgent, navigator.maxTouchPoints), []);
  const standalone = useMemo(() => isStandalone(), []);
  const [support, recheckSupport] = usePushSupport();
  const pushPossible = support === "prompt" || support === "granted" || support === "denied";
  const settings = useQuery({
    queryKey: notificationSettingsKey,
    queryFn: ({ signal }) => getNotificationSettings(signal),
    enabled: pushPossible,
    retryOnMount: false,
  });
  const endpoint = useEndpointHere(settings.data?.devices);
  const install = installStep({
    device,
    standalone,
    installedBefore: store.memory.installed,
    canPrompt: store.prompt !== null,
  });
  // A failed read leaves push out of the plan rather than holding the screen back.
  const publicKey = settings.isError ? null : settings.data?.push.publicKey;
  const push = pushStep({
    support,
    publicKey,
    subscribedHere:
      settings.data && endpoint !== undefined
        ? settings.data.devices.some((item) => item.endpoint === endpoint)
        : undefined,
  });
  return {
    device,
    standalone,
    install,
    push,
    publicKey: publicKey ?? null,
    canPrompt: store.prompt !== null,
    recheckSupport,
    reloadDevices: () => void settings.refetch(),
  };
}

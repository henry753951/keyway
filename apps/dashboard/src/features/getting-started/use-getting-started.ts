import { getIdentities, getMfaStatus, getOAuthProviders, getPasskeys } from "@/api/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { getOnboarding, saveOnboarding, type SaveProgress } from "./client";
import { useDeviceSetup } from "@/features/device-setup/use-device-setup";
import { useResource } from "@/hooks/use-resource";
import { planItems, progressOf, type Facts } from "./model";
import { useGettingStartedStore } from "./store";

/** Everything 開始使用, its home card and the account menu need: the same reads the pages use. */
export function useGettingStarted() {
  const store = useGettingStartedStore();
  const device = useDeviceSetup();
  const [passkeys, reloadPasskeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [mfa, reloadMfa] = useResource(getMfaStatus, ["account", "mfa"]);
  const [identities, reloadIdentities] = useResource(getIdentities, ["account", "identities"]);
  const [providers] = useResource(getOAuthProviders, ["oauth-providers"]);
  const client = useQueryClient();
  const queryKey = ["me", "onboarding", store.userId] as const;
  const onboarding = useQuery({
    queryKey,
    queryFn: ({ signal }) => getOnboarding(signal),
    retry: false,
  });
  const save = useMutation({ mutationFn: saveOnboarding });
  function record(outcome: SaveProgress["outcome"]) {
    const current = onboarding.data;
    if (
      !current ||
      current.outcome === "completed" ||
      current.outcome === outcome ||
      save.isPending
    )
      return;
    save.mutate(
      { version: current.version, outcome },
      {
        onSuccess(saved) {
          void client.cancelQueries({ queryKey });
          client.setQueryData(queryKey, saved);
        },
        onError(error) {
          if (error instanceof ApiError && error.status === 409) {
            toast.error("導覽已更新，請再試一次。");
            void onboarding.refetch();
          } else toast.error("導覽進度未儲存，請再試一次。");
        },
      },
    );
  }
  const offered =
    providers.status === "ready"
      ? providers.value
          .filter((provider) => provider.configured)
          .map((provider) => provider.provider)
      : [];
  const unlinked =
    identities.status === "ready"
      ? offered.filter((provider) => !identities.value.some((item) => item.provider === provider))
      : [];
  const facts: Facts = {
    passkeys: passkeys.status === "ready" ? passkeys.value.length : undefined,
    mfa:
      mfa.status === "ready"
        ? { available: mfa.value.available, enabled: mfa.value.totpEnabled }
        : mfa.status === "error"
          ? { available: false, enabled: false }
          : undefined,
    linked:
      providers.status === "ready" && identities.status === "ready"
        ? {
            offered: offered.length,
            linked: offered.length - unlinked.length,
          }
        : providers.status === "error" || identities.status === "error"
          ? { offered: 0, linked: 0 }
          : undefined,
    inApp: device.install === "open-in-browser",
    install: device.install,
    push: device.push,
  };
  // A read that failed leaves its item out rather than holding the screen back.
  if (passkeys.status === "error") facts.passkeys = null;
  const items = planItems(facts);
  return {
    items,
    onboarding: onboarding.data,
    record,
    failed:
      passkeys.status === "error" ||
      mfa.status === "error" ||
      providers.status === "error" ||
      identities.status === "error",
    unlinked,
    progress: progressOf(items),
    device,
    memory: store.memory,
    open: store.open,
    reload: {
      passkeys: reloadPasskeys,
      mfa: reloadMfa,
      identities: reloadIdentities,
      devices: device.reloadDevices,
    },
  };
}

export type GettingStarted = ReturnType<typeof useGettingStarted>;

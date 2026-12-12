import { AppWindow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getAppConsents, revokeAppConsent } from "@/api/client";
import type { AppConsent } from "@/api/contract";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { formatShortDate } from "@/ui/lib/format";
import { ProfileRow, RowButton, Section } from "@/ui/list";
import { EmptyState, Notice, PageState } from "@/ui/page-layout";
import { ListSkeleton } from "@/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";

export const appConsentsKey = ["account", "app-consents"] as const;

/**
 * 個人資料 › 授權的應用: apps made by members that this person let sign them in (2026-12-09). The
 * lab's own apps never ask, so they are not here. 撤銷 ends the app's access at once; the next
 * sign-in asks again.
 */
export function AppConsentsPage() {
  const [consents, reload] = useResource(getAppConsents, appConsentsKey);
  const [pending, setPending] = useState<AppConsent | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  async function revoke() {
    if (!pending || working) return;
    setWorking(true);
    setError("");
    try {
      await revokeAppConsent(pending.applicationId);
      reload();
      toast.success(`已撤銷 ${pending.name}。`);
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法撤銷，請稍後再試。"));
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  return (
    <>
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      <PageState
        status={consents.status}
        message={consents.status === "error" ? consents.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="profile" rows={2} />}
      >
        {consents.status === "ready" &&
          (consents.value.length === 0 ? (
            <EmptyState
              icon={<AppWindow aria-hidden />}
              title="沒有授權的應用"
              info="首次登入成員建立的應用時，會先請你授權。"
            />
          ) : (
            <Section label="授權的應用" footer="撤銷後，下次登入會再問一次。">
              {consents.value.map((consent) => (
                <ProfileRow
                  key={consent.applicationId}
                  avatar={
                    <span className="grid size-8 place-items-center rounded-[9px] bg-muted">
                      <AppWindow className="size-[18px]" aria-hidden />
                    </span>
                  }
                  name={consent.name}
                  subtitle={`${consent.owner} · ${formatShortDate(consent.grantedAt)}`}
                  trailing={
                    <RowButton destructive onClick={() => setPending(consent)}>
                      撤銷
                    </RowButton>
                  }
                />
              ))}
            </Section>
          ))}
      </PageState>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={`撤銷 ${pending?.name ?? ""}？`}
        description="它會立刻無法再取得你的資料。"
        confirmLabel="撤銷"
        destructive
        busy={working}
        onConfirm={() => void revoke()}
      />
    </>
  );
}

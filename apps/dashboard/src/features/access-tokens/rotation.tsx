import { History, RefreshCw, XCircle } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { ReauthCancelled } from "@/features/account/reauth/reauth-context";
import { useNow } from "@/hooks/use-now";
import { errorMessage } from "@/lib/errors";
import type { AccessToken } from "./client";
import {
  DEFAULT_OVERLAP_HOURS,
  MAX_OVERLAP_HOURS,
  overlapHours,
  previousDeadline,
  previousEnds,
} from "./rotation-model";

/** Shared by personal API tokens, route access tokens and service tokens. */
export function RotationSection({
  token,
  onRotate,
  onRevokePrevious,
  reload,
  inset = false,
}: {
  token: Pick<AccessToken, "previousValidUntil" | "expiresAt" | "revokedAt">;
  onRotate: (hours: number) => Promise<void>;
  onRevokePrevious: () => Promise<void>;
  reload: () => void;
  inset?: boolean;
}) {
  const id = useId();
  const now = useNow();
  const [hours, setHours] = useState(String(DEFAULT_OVERLAP_HOURS));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"rotate" | "revoke" | null>(null);
  const pending = useRef(false);
  const duration = overlapHours(hours);
  const previous = previousDeadline(token, now);
  if (token.revokedAt || (token.expiresAt && Date.parse(token.expiresAt) <= now)) return null;

  async function run(action: "rotate" | "revoke") {
    if (pending.current || (action === "rotate" && duration === null)) return;
    pending.current = true;
    setBusy(action);
    try {
      if (action === "rotate") {
        if (duration !== null) await onRotate(duration);
      } else {
        await onRevokePrevious();
        toast.success("已撤銷舊密鑰");
        setConfirming(false);
        reload();
      }
    } catch (error) {
      if (error instanceof ReauthCancelled) return;
      if (
        action === "revoke" &&
        error instanceof ApiError &&
        error.status === 409 &&
        error.code === "no_previous"
      ) {
        setConfirming(false);
        toast.info("舊密鑰已失效");
        reload();
      } else
        toast.error(
          errorMessage(error, action === "rotate" ? "暫時無法輪替。" : "暫時無法撤銷舊密鑰。"),
        );
    } finally {
      pending.current = false;
      setBusy(null);
    }
  }

  return (
    <>
      <InsetGroup
        inset={inset}
        caption="輪替"
        info="新密鑰只顯示一次。再輪替時，更早的密鑰會失效。"
        footnote={
          duration === null
            ? "請輸入 0 到 24 的整數。"
            : duration === 0
              ? "輪替後舊密鑰立即失效。"
              : "保留時間不會超過權杖的到期日。"
        }
      >
        {previous && (
          <>
            <Row icon={History} label="舊密鑰失效" value={previousEnds(previous)} tone="warn" />
            <Row
              icon={XCircle}
              label="立即撤銷舊密鑰"
              destructive
              disabled={!!busy}
              onClick={() => setConfirming(true)}
            />
          </>
        )}
        <FieldRow id={id} label="保留舊密鑰">
          <span className="flex min-w-0 items-center gap-2">
            <input
              id={id}
              className={insetControl}
              type="number"
              inputMode="numeric"
              disabled={!!busy}
              min={0}
              max={MAX_OVERLAP_HOURS}
              step={1}
              value={hours}
              aria-invalid={duration === null}
              onChange={(event) => setHours(event.target.value)}
            />
            <span className="shrink-0 text-[15px] text-muted-foreground">小時</span>
          </span>
        </FieldRow>
        <Row
          icon={RefreshCw}
          label="輪替"
          action
          busy={busy === "rotate"}
          disabled={!!busy || duration === null}
          onClick={() => void run("rotate")}
        />
      </InsetGroup>
      <ConfirmDialog
        open={confirming && !!previous}
        onOpenChange={setConfirming}
        busy={busy === "revoke"}
        title="撤銷舊密鑰？"
        description="仍使用舊密鑰的工具將無法存取。新密鑰不受影響。"
        destructive
        confirmLabel="撤銷"
        onConfirm={() => void run("revoke")}
      />
    </>
  );
}

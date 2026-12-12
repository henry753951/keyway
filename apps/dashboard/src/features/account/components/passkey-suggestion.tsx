import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getPasskeys } from "@/api/client";
import { PasskeyIcon } from "@/components/passkey-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useNavigate } from "@/lib/navigate";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";

/**
 * Right after accepting an invitation with GitHub / Discord: offers a Passkey on this device,
 * once, so signing in (and re-verifying) does not depend on the other site. Shown only when the
 * account has none yet; 「稍後」 leaves it to 帳號安全's checklist.
 */
export function PasskeySuggestion({ offer }: { offer: boolean }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const reauth = useReauth();
  const navigate = useNavigate();
  const client = useQueryClient();

  useEffect(() => {
    if (!offer) return;
    const controller = new AbortController();
    getPasskeys(controller.signal)
      .then((passkeys) => setOpen(passkeys.length === 0))
      .catch(() => undefined);
    return () => controller.abort();
  }, [offer]);

  async function add() {
    if (adding) return;
    setAdding(true);
    setError("");
    try {
      const created = await reauth(registerPasskey);
      await client.invalidateQueries({ queryKey: ["account", "passkeys"] });
      setOpen(false);
      toast.success("已新增 Passkey");
      navigate(`/security/passkeys/${created.id}/name?new=1`);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
    } finally {
      setAdding(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !adding && setOpen(next)}>
      <DialogContent surface="adaptive" showCloseButton={false} className="gap-6 sm:max-w-[25rem]">
        <DialogHeader className="gap-1.5 text-left">
          <PasskeyIcon className="mb-2 size-9 text-primary" aria-hidden />
          <DialogTitle className="text-[17px] leading-snug">新增 Passkey</DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed">
            之後在這台裝置用 Passkey 登入，不必再經過其他網站。
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm leading-relaxed text-destructive">
            {error}
          </p>
        )}
        <div className="grid grid-cols-1 gap-1">
          <Button
            className="h-12 rounded-full text-[15px]"
            disabled={adding}
            onClick={() => void add()}
          >
            {adding ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <PasskeyIcon aria-hidden />
            )}
            新增 Passkey
          </Button>
          <Button
            variant="ghost"
            className="h-11 rounded-full text-muted-foreground hover:text-foreground"
            disabled={adding}
            onClick={() => setOpen(false)}
          >
            稍後
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

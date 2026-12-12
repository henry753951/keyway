import { Link2, Link2Off, Mail, RefreshCw } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { createInviteLink, getOpenInvite, revokeInviteLink, type InviteLink } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { InsetGroup, Row } from "@/components/inset-group";
import { Input } from "@/components/ui/input";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { CopyButton } from "@/features/nas/copy-button";
import { useMailEnabled } from "@/hooks/use-mail-enabled";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";

const dateTime = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" });

/**
 * A link created with the account (POST /admin/users), handed to the account's page once so
 * it opens the sheet straight away. Kept in memory only: a reload never shows it again.
 */
const created = new Map<string, InviteLink>();
export const handOverInviteLink = (userId: string, link: InviteLink) => created.set(userId, link);

/** Shows a fresh link once: it is never readable again after the sheet closes. */
export function InviteLinkSheet({
  link,
  displayName,
  email,
  onClose,
}: {
  link: InviteLink | null;
  displayName: string;
  email: string;
  onClose: () => void;
}) {
  const recovery = link?.purpose === "RECOVERY";
  const mailed = link?.emailed === "sent";
  return (
    <EditSheet
      open={link !== null}
      onOpenChange={(open) => !open && onClose()}
      title={recovery ? "補登入方式連結" : "邀請連結"}
      description={
        mailed
          ? `已寄到 ${email}。`
          : recovery
            ? `傳給 ${displayName}，讓對方新增 Passkey 或連結帳號。`
            : `傳給 ${displayName}，讓對方設定第一個登入方式。`
      }
    >
      {link && (
        <InsetGroup
          caption="連結"
          footnote={`只能使用一次，${dateTime.format(new Date(link.expiresAt))} 失效。關閉後無法再看到。`}
        >
          <li className="flex items-center gap-2 px-4 py-2">
            <Input
              readOnly
              value={link.url}
              aria-label="連結"
              onFocus={(event) => event.currentTarget.select()}
              className="h-11 flex-1 border-0 bg-transparent px-0 font-mono text-[13px] shadow-none"
            />
            <CopyButton value={link.url} label="連結" />
          </li>
        </InsetGroup>
      )}
    </EditSheet>
  );
}

/**
 * The invitation rows on an account: a pending account gets 邀請連結 (its first sign-in
 * method); an active one gets 補登入方式連結, for someone who lost every way in. Making a new
 * link stops the previous one.
 */
export function InviteLinkRows({ user }: { user: AdminUser }) {
  const reauth = useReauth();
  const load = useCallback((signal: AbortSignal) => getOpenInvite(user.id, signal), [user.id]);
  const [open, reload] = useResource(load, ["admin", "users", user.id, "invite-link"], true, true);
  const [link, setLink] = useState<InviteLink | null>(() => {
    const handed = created.get(user.id) ?? null;
    created.delete(user.id);
    return handed;
  });
  const mail = useMailEnabled();
  const [busy, setBusy] = useState<"create" | "mail" | "revoke" | null>(null);
  const [confirming, setConfirming] = useState<"replace" | "mail" | "revoke" | null>(null);
  if (user.status === "DISABLED") return null;
  const recovery = user.status === "ACTIVE";
  const current = open.status === "ready" ? open.value : null;

  async function create(sendEmail = false) {
    setConfirming(null);
    setBusy(sendEmail ? "mail" : "create");
    try {
      // A recovery link for an active account needs a recent verification.
      const issue = () => createInviteLink(user.id, sendEmail);
      const issued = await (recovery ? reauth(issue) : issue());
      if (issued.emailed === "sent") toast.success(`已寄到 ${user.email}`);
      else {
        if (issued.emailed === "failed") toast.warning("信沒有寄出，請複製連結給對方。");
        setLink(issued);
      }
      reload();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法建立連結，請稍後再試。"));
    } finally {
      setBusy(null);
    }
  }

  async function revoke() {
    setConfirming(null);
    setBusy("revoke");
    try {
      await revokeInviteLink(user.id);
      toast.success("已撤銷連結");
      reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法撤銷連結，請稍後再試。"));
    } finally {
      setBusy(null);
    }
  }

  const label = recovery ? "補登入方式連結" : "邀請連結";
  return (
    <>
      <Row
        icon={current ? RefreshCw : Link2}
        label={current ? `重新產生${label}` : `建立${label}`}
        detail={
          current ? `目前的連結 ${dateTime.format(new Date(current.expiresAt))} 失效` : undefined
        }
        action
        busy={busy === "create"}
        disabled={busy !== null}
        onClick={() => (current ? setConfirming("replace") : void create())}
      />
      {mail && (
        <Row
          icon={Mail}
          label={`寄${label}`}
          detail={user.email}
          action
          busy={busy === "mail"}
          disabled={busy !== null}
          onClick={() => (current ? setConfirming("mail") : void create(true))}
        />
      )}
      {current && (
        <Row
          icon={Link2Off}
          label={`撤銷${label}`}
          destructive
          action
          busy={busy === "revoke"}
          disabled={busy !== null}
          onClick={() => setConfirming("revoke")}
        />
      )}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(next) => !next && setConfirming(null)}
        title={
          confirming === "revoke"
            ? `撤銷${label}？`
            : confirming === "mail"
              ? `寄出新的${label}？`
              : `重新產生${label}？`
        }
        description="目前的連結會立即失效。"
        confirmLabel={
          confirming === "revoke" ? "撤銷" : confirming === "mail" ? "寄出" : "重新產生"
        }
        destructive={confirming === "revoke"}
        onConfirm={() => void (confirming === "revoke" ? revoke() : create(confirming === "mail"))}
      />
      <InviteLinkSheet
        link={link}
        displayName={user.displayName}
        email={user.email}
        onClose={() => setLink(null)}
      />
    </>
  );
}

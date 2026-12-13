import { OverlaySession } from "@/ui/overlay-session";
import { useQuery } from "@tanstack/react-query";
import { UserMinus, ClipboardCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { AdminUser } from "@/api/contract";
import { ApiError } from "@/api/client";
import { DeletionReview } from "@/ui/deletion-review";
import { ActionRow, Section, ValueRow } from "@/ui/list";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import {
  deleteUser,
  getUserDeletion,
  userDeletionLines,
  getFollowUps,
  reviewFollowUp,
  type UserDeletion,
} from "../lib/user-deletion";
const messages: Record<string, string> = {
  last_admin: "請先指定另一位管理員。",
  apps_owned: "請先移轉這位成員的應用。",
  cannot_delete_self: "無法刪除自己的帳號。",
  nas_sync_busy: "NAS 正在同步，請稍後再試。",
  nas_disable_failed: "尚未刪除帳號。請先確認 NAS 停用與同步狀態。",
  nas_identity_unverified: "尚未刪除帳號。請先核對 NAS 帳號與 UID。",
  deletion_conflict: "資料已變更，請重新檢視刪除範圍。",
};
export function DeleteUser({ user, onDeleted }: { user: AdminUser; onDeleted: () => void }) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<UserDeletion | null>(null);
  const reauth = useReauth();
  async function open() {
    setLoading(true);
    try {
      setPreview(await getUserDeletion(user.id));
    } catch (error) {
      toast.error(errorMessage(error, "讀不到刪除範圍。"));
    } finally {
      setLoading(false);
    }
  }
  async function remove() {
    try {
      const result = await reauth(() => deleteUser(user.id), "strong");
      toast.success(
        result.followUp ? "已刪除 Keyway 帳號，請檢視外部帳號。" : "已刪除 Keyway 帳號",
      );
      onDeleted();
      return true;
    } catch (error) {
      if (!(error instanceof ReauthCancelled)) {
        setPreview(null);
        toast.error(
          (error instanceof ApiError && messages[error.code ?? ""]) ||
            errorMessage(error, "暫時無法刪除。"),
        );
      }
      return false;
    }
  }
  const blocked = preview && (preview.self || preview.lastAdmin || preview.apps.length > 0);
  return (
    <Section label="刪除">
      <ActionRow
        icon={UserMinus}
        label="刪除成員"
        destructive
        busy={loading}
        onClick={() => void open()}
      />
      {preview && blocked && (
        <>
          <ValueRow
            label="暫時無法刪除"
            value={
              preview.self
                ? messages.cannot_delete_self
                : preview.lastAdmin
                  ? messages.last_admin
                  : messages.apps_owned
            }
          />
          {preview.apps.map((app) => (
            <ValueRow key={app.id} label="待移轉" value={app.name} />
          ))}
        </>
      )}
      <OverlaySession value={blocked ? null : preview}>
        {(preview, control) => (
          <DeletionReview
            {...control}
            onOpenChange={(next) => !next && setPreview(null)}
            title={`刪除「${preview.user.displayName}」？`}
            {...userDeletionLines(preview)}
            hold
            summary="刪除後無法復原 Keyway 帳號。"
            confirmLabel="刪除成員"
            onDelete={remove}
          >
            <p className="text-[13px] text-muted-foreground">
              外部服務的帳號與資料會保留，請另行檢查存取權限。
            </p>
          </DeletionReview>
        )}
      </OverlaySession>
    </Section>
  );
}
export function DeletionFollowUps() {
  const query = useQuery({
    queryKey: ["admin", "user-deletion-follow-ups"],
    queryFn: ({ signal }) => getFollowUps(signal),
    retry: false,
    staleTime: 0,
  });
  const reauth = useReauth();
  const [busy, setBusy] = useState("");
  async function mark(id: string) {
    if (busy) return;
    setBusy(id);
    try {
      await reauth(() => reviewFollowUp(id), "strong");
      await query.refetch();
    } catch (error) {
      if (!(error instanceof ReauthCancelled)) toast.error(errorMessage(error, "暫時無法標記。"));
    } finally {
      setBusy("");
    }
  }
  if (!query.data?.length) return null;
  return (
    <Section caption="待檢視的外部帳號" info="標記已檢視只會移出清單。請到各服務管理帳號與資料。">
      {query.data.map((row) => (
        <div key={row.userId}>
          <ValueRow
            label={`@${row.username}`}
            value={new Date(row.deletedAt).toLocaleDateString("zh-TW")}
          />
          {row.nas && (
            <ValueRow
              label={row.nas.action === "disabled" ? "NAS 已停用" : "NAS 已保留"}
              value={`${row.nas.username}（UID ${row.nas.uid ?? "待核對"}）`}
            />
          )}
          {row.identities.map((item) => (
            <ValueRow
              key={item.provider + item.providerUserId}
              label={item.provider}
              value={item.username || item.providerUserId}
            />
          ))}
          <ActionRow
            icon={ClipboardCheck}
            label="標記已檢視"
            busy={busy === row.userId}
            onClick={() => void mark(row.userId)}
          />
        </div>
      ))}
    </Section>
  );
}

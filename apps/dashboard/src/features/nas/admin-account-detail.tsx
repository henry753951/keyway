import { HardDrive, Hash, KeyRound, Power, ShieldCheck, UserRound, UsersRound } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { getUser, updateUser, type UpdateUserInput } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup, Row, ToggleRow } from "@/components/inset-group";
import { Notice } from "@/components/page-layout";
import { Segmented } from "@/components/segmented";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { describeNasError, type NasItem } from "./admin-model";
import { CopyButton } from "./copy-button";
import type { NasOverview } from "./client";

type Tier = NasItem["tier"];
const tierLabel = { MEMBER: "NAS 一般成員", ADMIN: "NAS 管理員" } as const;
const accessLabel = (tier: Tier | null) => (tier ? tierLabel[tier] : "不開通");

/**
 * One NAS account: who it is, what it may do, and whether NAS has caught up. Tier and access
 * change the person's Keyway NAS permission (PATCH /admin/users/{id}) behind re-verification;
 * the sync applies it to DSM.
 */
export function NasAccountDetail({
  item,
  data,
  currentUserId,
}: {
  item: NasItem;
  data: NasOverview;
  currentUserId: string;
}) {
  const load = useCallback((signal: AbortSignal) => getUser(item.userId, signal), [item.userId]);
  const [userResource] = useResource(load, ["admin", "user", item.userId], true, true);
  const user = userResource.status === "ready" ? userResource.value : null;
  // The saved permission; the NAS account shows what was last applied.
  const desired: Tier | null = user ? (user.nasTier ?? null) : item.tier;
  const shownTier = desired ?? item.tier;
  const groups = data.groups.find((row) => row.tier === shownTier)?.groups ?? [];
  const self = item.userId === currentUserId;

  return (
    <article aria-label={`${item.displayName} 的 NAS 帳號`} className="min-w-0">
      <SyncState item={item} desired={desired} user={user} />
      <InsetGroup
        caption="帳號"
        footnote={
          !item.linked && !item.passwordSetAt && item.status === "ACTIVE"
            ? "本人在「NAS 帳號」設定密碼後，才能用 SMB 或 DSM 登入。"
            : undefined
        }
      >
        <Row
          icon={HardDrive}
          label={<code className="font-mono text-[14px] break-all">{item.username}</code>}
          trailing={<CopyButton value={item.username} label="NAS 帳號" className="-mr-2" />}
        />
        {item.linked && <Row icon={Hash} label="DSM UID" value={item.nasUid ?? "—"} />}
        <Row
          icon={KeyRound}
          label="密碼"
          value={
            item.linked
              ? "由 DSM 管理"
              : item.passwordSetAt
                ? `${formatShortDate(item.passwordSetAt)} 設定`
                : "尚未設定"
          }
          tone={item.linked || item.passwordSetAt ? "default" : "muted"}
        />
        <Row
          icon={UserRound}
          label="成員"
          value={`@${item.keywayUsername}`}
          href={`/admin/users/u/${encodeURIComponent(item.userId)}`}
        />
      </InsetGroup>
      <AccessRows
        key={`${item.userId}:${desired ?? "none"}`}
        item={item}
        user={user}
        desired={desired}
        shownTier={shownTier}
        groups={groups}
        self={self}
      />
    </article>
  );
}

/** Where the account stands, in one line; a failure says what went wrong and what happens next. */
function SyncState({
  item,
  desired,
  user,
}: {
  item: NasItem;
  desired: Tier | null;
  user: AdminUser | null;
}) {
  const pendingUser = (user?.status ?? item.userStatus) === "PENDING";
  const waiting =
    item.status !== "ERROR" &&
    item.status !== "APPLYING" &&
    ((desired === null && item.status !== "DISABLED") ||
      (desired !== null && (item.status === "DISABLED" || desired !== item.tier)));
  let note: string | null = null;
  if (item.status === "ERROR") note = `${describeNasError(item.errorCode)}系統會自動重試。`;
  else if (pendingUser && desired !== null)
    note = item.linked
      ? "Keyway 帳號待啟用，原 NAS 帳號維持不變。"
      : "帳號待啟用，驗證 Email 後自動開通。";
  else if (item.status === "APPLYING" || waiting) note = "已儲存，等待同步到 NAS。";
  // The state itself is in the page header; this says what happens next.
  if (!note) return null;
  return (
    <Notice tone={item.status === "ERROR" ? "error" : "info"} className="mb-6">
      {note}
    </Notice>
  );
}

/** 身分 and NAS 存取: each change is confirmed, then re-verified and saved. */
function AccessRows({
  item,
  user,
  desired,
  shownTier,
  groups,
  self,
}: {
  item: NasItem;
  user: AdminUser | null;
  desired: Tier | null;
  shownTier: Tier;
  groups: string[];
  self: boolean;
}) {
  const reauth = useReauth();
  const [pending, setPending] = useState<{ tier: Tier | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = user !== null && !busy;

  async function apply() {
    if (!pending || !user) return;
    setBusy(true);
    try {
      const input: UpdateUserInput = { nasTier: pending.tier, expectedNasTier: desired };
      await reauth(() => updateUser(item.userId, input));
      toast.success("已儲存，等待 NAS 同步");
      setPending(null);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法完成變更。"));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  const next = pending?.tier ?? null;
  const consequence = item.linked
    ? next === null
      ? "同步時會停用原 DSM 帳號，保留權限與檔案。"
      : "若原帳號已停用，請另在 DSM 啟用。"
    : next === "ADMIN"
      ? "此人將能管理 DSM 與所有共享資料夾。"
      : next === null
        ? "既有帳號與檔案保留。"
        : "";
  return (
    <>
      <InsetGroup
        caption="權限"
        info={
          item.linked
            ? "原有群組和資料夾權限由 DSM 管理。停用後需在 DSM 另行啟用。"
            : "與 Keyway 角色分開設定；變更後系統自動同步到 NAS。"
        }
      >
        <ToggleRow
          icon={Power}
          label="NAS 存取"
          checked={desired !== null}
          disabled={!ready}
          onChange={(on) => setPending({ tier: on ? shownTier : null })}
        />
        {item.linked ? (
          <>
            <Row icon={ShieldCheck} label="綁定時身分" value={tierLabel[item.tier]} />
            <Row icon={UsersRound} label="群組與權限" value="由 DSM 管理" />
          </>
        ) : (
          <>
            <Row
              icon={ShieldCheck}
              label="身分"
              trailing={
                <Segmented
                  label="NAS 身分"
                  value={shownTier}
                  disabled={!ready || desired === null}
                  options={[
                    { value: "MEMBER", label: "成員" },
                    { value: "ADMIN", label: "管理員" },
                  ]}
                  onChange={(tier) => tier !== desired && setPending({ tier })}
                />
              }
            />
            <Row
              icon={UsersRound}
              label="群組"
              value={<code className="font-mono text-[14px]">{groups.join(" + ") || "—"}</code>}
            />
          </>
        )}
      </InsetGroup>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        busy={busy}
        destructive={next !== "MEMBER"}
        title={`變更「${item.displayName}」的 NAS 權限？`}
        description={`${accessLabel(desired)} → ${accessLabel(next)}。${consequence}${self ? "你也要重新登入。" : "此人的所有裝置會登出。"}`}
        confirmLabel="套用"
        onConfirm={() => void apply()}
      />
    </>
  );
}

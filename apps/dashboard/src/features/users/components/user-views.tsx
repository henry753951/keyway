import {
  HardDrive,
  KeyRound,
  Link2,
  Mail,
  MonitorSmartphone,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  ToggleRight,
  UsersRound,
} from "lucide-react";
import { useCallback, useId, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  getUser,
  getUserSecurity,
  resetUserMfa,
  updateUser,
  type UpdateUserInput,
} from "@/api/client";
import { isAssignedRole, type AdminUser } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup, Row } from "@/components/inset-group";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { NavButton, Notice } from "@/components/page-layout";
import { PasskeyIcon } from "@/components/passkey-icon";
import { providerLabel } from "@/components/provider-icons";
import { SaveBar } from "@/components/settings-page";
import type { Tone } from "@/components/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { CheckRows, ChoiceRows } from "@/components/choice-rows";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { DRILL_IN_QUERY } from "@/components/section-layout";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { roleChoices, roleText } from "@/lib/roles";
import { InviteLinkRows } from "./invite-link";
import { viewPath, type UserSection, type UserTab, type View } from "../lib/views";

export const statusLabel = { PENDING: "待啟用", ACTIVE: "啟用", DISABLED: "停用" } as const;
export const statusTone: Record<AdminUser["status"], Tone> = {
  PENDING: "warn",
  // Active is the normal state: never green.
  ACTIVE: "neutral",
  DISABLED: "neutral",
};
export const sessionsInfo = "儲存後會登出此人的所有裝置；改的是你自己，你也要重新登入。";
export const nasChoices = [
  { value: "NONE", label: "不開通", hint: "既有帳號與檔案保留" },
  { value: "MEMBER", label: "NAS 一般成員", hint: "依成員群組的資料夾權限" },
  { value: "ADMIN", label: "NAS 管理員", hint: "管理 DSM 與所有共享資料夾" },
] as const;
export type NasChoice = (typeof nasChoices)[number]["value"];
export const nasLabel = (tier: AdminUser["nasTier"]) =>
  nasChoices.find((choice) => choice.value === (tier ?? "NONE"))!.label;

/** The NAS tiers as check-mark rows; render inside an InsetGroup. */
export function NasChoiceList({
  value,
  onChange,
}: {
  value: NasChoice;
  onChange: (tier: NasChoice) => void;
}) {
  return (
    <ChoiceRows name="user-nas-tier" value={value} onChange={onChange} options={[...nasChoices]} />
  );
}

/** Loads one account; the list may not hold it (search, paging, a direct link). */
export function useUser(id: string) {
  const load = useCallback((signal: AbortSignal) => getUser(id, signal), [id]);
  return useResource(load, ["admin", "user", id], true, true);
}

export function useUserSecurity(id: string) {
  const load = useCallback((signal: AbortSignal) => getUserSecurity(id, signal), [id]);
  return useResource(load, ["admin", "user-security", id], true, true);
}

export const passkeySummary = (passkeys: number | null) =>
  passkeys === null ? undefined : passkeys ? `${passkeys} 把` : "沒有";

/**
 * 概覽: who this is, each fact one tap from where it changes. On wide screens the 存取 group
 * repeats the split view's pages with their values; on phones the section list above shows them.
 */
export function UserOverviewTab({
  user,
  go,
  nas,
}: {
  user: AdminUser;
  go: (view: View) => void;
  /** The NAS connector is set up: show the NAS row. */
  nas: boolean;
}) {
  const wide = useMediaQuery(DRILL_IN_QUERY);
  const [security] = useUserSecurity(user.id);
  const passkeys = security.status === "ready" ? security.value.passkeys : null;
  const section = (name: UserSection) => ({ name: "section", id: user.id, section: name }) as const;
  const tab = (name: UserTab) => ({ name: "user", id: user.id, tab: name }) as const;
  const row = (view: View) => ({ href: viewPath(view), onNavigate: () => go(view) });
  return (
    <>
      <InsetGroup caption="帳號" info={sessionsInfo}>
        <Row
          icon={UsersRound}
          label="使用者名稱"
          value={`@${user.username}`}
          {...row(section("username"))}
        />
        <Row icon={Mail} label="Email" value={user.email} {...row(section("email"))} />
        <Row
          icon={ToggleRight}
          label="帳號狀態"
          value={statusLabel[user.status]}
          tone={user.status === "PENDING" ? "warn" : "default"}
          {...row(section("status"))}
        />
        {user.status === "PENDING" && <InviteLinkRows user={user} />}
      </InsetGroup>
      {wide && (
        <InsetGroup caption="存取">
          <Row
            icon={ShieldCheck}
            label="角色"
            value={roleText(user.roles)}
            {...row(tab("roles"))}
          />
          <Row
            icon={PasskeyIcon}
            label="Passkey"
            value={passkeySummary(passkeys) ?? "…"}
            tone={passkeys === 0 && user.status === "ACTIVE" ? "warn" : "default"}
            {...row(tab("security"))}
          />
          {nas && (
            <Row icon={HardDrive} label="NAS" value={nasLabel(user.nasTier)} {...row(tab("nas"))} />
          )}
        </InsetGroup>
      )}
    </>
  );
}

/** 登入與安全: counts and states only, never the factors themselves; reset the authenticator. */
export function UserSecurityTab({
  user,
  currentUserId,
  go,
}: {
  user: AdminUser;
  currentUserId: string;
  go: (view: View) => void;
}) {
  const [security, reload] = useUserSecurity(user.id);
  const value = security.status === "ready" ? security.value : null;
  if (!value)
    return (
      <PageState
        status={security.status === "error" ? "error" : "loading"}
        message={security.status === "error" ? security.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton rows={2} />}
      />
    );
  const noPasskey = value.passkeys === 0 && user.status === "ACTIVE";
  const reset: View = { name: "section", id: user.id, section: "mfa" };
  return (
    <>
      <InsetGroup
        caption="登入方式"
        info="只顯示數量與狀態，不顯示驗證因素本身。"
        footnote={noPasskey ? "沒有 Passkey 時，只能用連結的帳號登入。" : undefined}
      >
        <Row
          icon={PasskeyIcon}
          label="Passkey"
          value={passkeySummary(value.passkeys)}
          tone={noPasskey ? "warn" : "default"}
        />
        <Row
          icon={Smartphone}
          label="驗證器"
          value={value.totpEnabled ? "已開啟" : "未開啟"}
          tone={value.totpEnabled ? "default" : "muted"}
        />
        {value.totpEnabled && (
          <Row icon={KeyRound} label="剩餘復原碼" value={`${value.recoveryCodesRemaining} 組`} />
        )}
        <Row
          icon={Link2}
          label="連結帳號"
          value={
            value.identities.length
              ? value.identities.map((provider) => providerLabel[provider]).join("、")
              : "沒有"
          }
        />
      </InsetGroup>
      {user.status === "ACTIVE" && user.id !== currentUserId && (
        <InsetGroup caption="復原" footnote="對方失去所有登入方式時，傳這個連結給他。">
          <InviteLinkRows user={user} />
        </InsetGroup>
      )}
      <InsetGroup caption="裝置">
        <Row icon={MonitorSmartphone} label="登入中" value={`${value.activeSessions} 個`} />
      </InsetGroup>
      {value.totpEnabled && user.id !== currentUserId && (
        <InsetGroup label="重設驗證器">
          <Row
            icon={RotateCcw}
            label="重設驗證器"
            destructive
            href={viewPath(reset)}
            onNavigate={() => go(reset)}
          />
        </InsetGroup>
      )}
    </>
  );
}

export type UserChange = "status" | "roles" | "nas" | "mfa";

/**
 * One change to one account, with its own confirmation and authorization flow.
 *
 * - 角色 and NAS are tabs under the account's header: the form stays after saving and saves
 *   with the sticky SaveBar.
 * - 帳號狀態 and 重設驗證器 are pages of their own: `header` draws the page's nav bar with the
 *   submit on the title's line, and the page returns to its tab when done.
 */
export function UserChangeForm({
  user,
  change,
  currentUserId,
  onDone,
  onChanged,
  header,
}: {
  user: AdminUser;
  change: UserChange;
  currentUserId: string;
  /** After a successful change. */
  onDone: () => void;
  onChanged: () => void;
  /** A page of its own: draws the nav bar with this submit button. */
  header?: (submit: ReactNode) => ReactNode;
}) {
  const formId = useId();
  const otherRoles = user.roles.some((role) => !isAssignedRole(role));
  const [status, setStatus] = useState<AdminUser["status"]>(user.status);
  const [roles, setRoles] = useState<string[]>(user.roles.filter(isAssignedRole));
  const [expectedRoles] = useState(user.roles);
  const [expectedNasTier] = useState(user.nasTier ?? null);
  const [nasTier, setNasTier] = useState<NasChoice>(expectedNasTier ?? "NONE");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const self = user.id === currentUserId;
  const reauth = useReauth();
  const desiredNasTier = nasTier === "NONE" ? null : nasTier;

  const input: UpdateUserInput =
    change === "status"
      ? status !== user.status
        ? { status }
        : {}
      : change === "roles" &&
          (roles.length !== user.roles.filter(isAssignedRole).length ||
            roles.some((role) => !user.roles.includes(role)))
        ? { roles: roles.filter(isAssignedRole), expectedRoles }
        : change === "nas" && desiredNasTier !== expectedNasTier
          ? { nasTier: desiredNasTier, expectedNasTier }
          : {};
  const changed = Object.keys(input).length > 0;
  const invalid = change === "roles" && roles.length === 0;
  const disabled = change === "mfa" ? reason.trim().length < 2 : !changed || invalid;
  const label = change === "mfa" ? "重設" : "儲存";

  async function apply() {
    if (busy) return;
    setConfirming(false);
    setBusy(true);
    setError("");
    try {
      if (change === "mfa") {
        await reauth(() => resetUserMfa(user.id, reason.trim()), "strong");
        toast.success("已重設驗證器");
      } else if (change === "nas") {
        await reauth(() => updateUser(user.id, input));
        toast.success("已儲存，等待 NAS 同步");
      } else {
        await reauth(() => updateUser(user.id, input), "strong");
        toast.success(self ? "已更新，請重新登入" : "已更新，此人的裝置已登出");
      }
      onChanged();
      onDone();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法變更，請稍後再試。"));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled) setConfirming(true);
  }

  const signOut = self ? "你也要重新登入。" : "此人的所有裝置會登出。";
  return (
    <>
      {header?.(
        <NavButton type="submit" form={formId} busy={busy} disabled={disabled}>
          {label}
        </NavButton>,
      )}
      {header && error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      <form id={formId} onSubmit={submit}>
        {change === "nas" && (
          <InsetGroup
            caption="NAS 權限"
            info={`與 Keyway 角色分開設定；停用的帳號不會取得 NAS 存取。${sessionsInfo}`}
            footnote="待啟用帳號先保留權限，接受邀請後開通。"
          >
            <NasChoiceList value={nasTier} onChange={setNasTier} />
          </InsetGroup>
        )}
        {change === "status" && (
          <InsetGroup
            caption="帳號狀態"
            info={`對方接受邀請後才能啟用；誤停用且從未啟用的帳號可改回待啟用，再發一次邀請連結。最後一位管理員不能停用。${sessionsInfo}`}
          >
            <ChoiceRows
              name="user-status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "PENDING", label: "待啟用", hint: "重新走首次登入" },
                { value: "ACTIVE", label: "啟用", hint: "可以登入與使用應用" },
                { value: "DISABLED", label: "停用", hint: "不能登入，所有裝置登出" },
              ]}
            />
          </InsetGroup>
        )}
        {change === "roles" && (
          <InsetGroup
            caption="Keyway 角色"
            info={`至少保留一個角色；最後一位管理員不能移除管理員。${sessionsInfo}`}
            footnote={otherRoles ? "保留其他角色。請到「角色」調整團隊成員。" : undefined}
          >
            <CheckRows options={roleChoices} value={roles} onChange={setRoles} />
          </InsetGroup>
        )}
        {change === "mfa" && (
          <InsetGroup
            caption="原因"
            info="系統會寄通知信給此人並記錄原因；此人重新登入後自行設定。"
            footnote="會移除驗證器與復原碼，並登出此人的所有裝置。"
          >
            <li className="px-4 py-1.5">
              <Textarea
                aria-label="原因"
                value={reason}
                maxLength={200}
                rows={3}
                onChange={(event) => setReason(event.target.value)}
                placeholder="例如：遺失手機，已當面確認身分"
                className="min-h-20 resize-none rounded-none border-0 bg-transparent px-0 text-[15px] shadow-none focus-visible:ring-0 md:text-[15px] dark:bg-transparent"
              />
            </li>
          </InsetGroup>
        )}
        {!header && <SaveBar label={label} busy={busy} disabled={disabled} error={error} />}
      </form>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        busy={busy}
        destructive={
          change === "mfa" || (change === "nas" ? nasTier !== "MEMBER" : status === "DISABLED")
        }
        title={
          change === "mfa"
            ? `重設「${user.displayName}」的驗證器？`
            : change === "nas"
              ? `變更「${user.displayName}」的 NAS 權限？`
              : change === "status"
                ? `變更「${user.displayName}」的帳號狀態？`
                : `變更「${user.displayName}」的角色？`
        }
        description={
          change === "mfa"
            ? "驗證器與復原碼會被移除，此人的所有裝置會登出。"
            : change === "nas"
              ? `${nasLabel(expectedNasTier)} → ${nasLabel(desiredNasTier)}。${nasTier === "NONE" ? "既有帳號與檔案保留。" : ""}${signOut}`
              : change === "status"
                ? `${statusLabel[user.status]} → ${statusLabel[status]}。${signOut}`
                : `${roleText(user.roles.filter(isAssignedRole))} → ${roleText(roles)}。${signOut}`
        }
        confirmLabel={change === "mfa" ? "重設驗證器" : "套用"}
        onConfirm={() => void apply()}
      />
    </>
  );
}

import { AppLaunchRow } from "@/components/app-launch-link";
import {
  ArrowUpRight,
  BookOpen,
  FolderOpen,
  HardDrive,
  Hash,
  KeyRound,
  RefreshCcw,
} from "lucide-react";
import { useState } from "react";
import { CopyRow, NavigationRow, Section, ValueRow } from "@/ui/list";
import { EmptyState, PageState } from "@/ui/page-layout";
import { ListSkeleton } from "@/ui/skeleton";
import { TabIntro } from "@/ui/tab-intro";
import { ViewTransition } from "@/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/ui/navigation/nested-pages";
import { FlowDialog } from "@/ui/flow-dialog";
import { accountCrumbs } from "@/features/account/crumbs";
import { ConnectGuide } from "./connect-guide";
import { getMyNas, nasStatus, type NasAccount } from "./client";
import { PasswordView } from "./password-view";
import { SavedPassword } from "./saved-password";
import { parseSmbPath, smbAddress, visitorDesktopOs } from "./smb";

const BASE = "/account/nas";
type View = { name: "overview" } | { name: "password" };
const parseView = (pathname: string): View =>
  pathname.slice(BASE.length).split("/").filter(Boolean)[0] === "password"
    ? { name: "password" }
    : { name: "overview" };
const viewPath = (view: View) => (view.name === "password" ? `${BASE}/password` : BASE);

/**
 * 個人資料 › NAS 帳號 (a tab of the account section, whose header names it). The account and the
 * normal way in (single sign-on) first; then what mounting folders (SMB) needs: the address and
 * the separate password, which has its own page because it signs in on its own. Mounting instructions stay in the local guide.
 */
export function NasAccountPage() {
  const [resource, reload] = useResource(getMyNas, ["nas", "me"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  const skeleton = (
    <>
      <ListSkeleton variant="value" rows={3} />
      <ListSkeleton variant="navigation" caption rows={2} />
    </>
  );
  // Both returns are one PageState, so a placeholder that appeared keeps its minimum and fades.
  if (resource.status !== "ready")
    return (
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={skeleton}
      />
    );
  const data = resource.value;
  const account = data.account;
  // Older servers do not grant linked accounts the ability to change DSM credentials.
  const passwordEnabled = Boolean(
    account && (!account.linked || ("passwordEnabled" in data && data.passwordEnabled === true)),
  );
  return (
    <PageState status="ready" skeleton={skeleton}>
      <ViewTransition viewKey={viewPath(view)} depth={view.name === "overview" ? 0 : 1}>
        {view.name === "password" && account && data.configured && passwordEnabled ? (
          <PasswordView
            account={account}
            key={account.userId}
            crumbs={accountCrumbs(
              { label: "NAS 帳號", href: BASE, onNavigate: () => back({ name: "overview" }) },
              { label: "SMB 密碼", href: viewPath(view) },
            )}
            onDone={() => {
              reload();
              back({ name: "overview" });
            }}
            onUnknown={reload}
          />
        ) : (
          <>
            {!data.configured ? (
              <EmptyState icon={<HardDrive />} title="NAS 帳號服務尚未啟用" />
            ) : !account ? (
              <EmptyState
                icon={<HardDrive />}
                title="還沒有 NAS 帳號"
                info="請管理員為你開通，開通後會收到通知。"
              />
            ) : (
              <Overview
                account={account}
                dsmUrl={data.dsmUrl}
                passwordEnabled={passwordEnabled}
                smbPath={data.smbPath}
                openPassword={() => go({ name: "password" })}
              />
            )}
          </>
        )}
      </ViewTransition>
    </PageState>
  );
}

const tiers = {
  MEMBER: {
    label: "一般成員",
    info: "在 NAS 上屬於成員群組：可以使用個人的 home 與共享資料夾，實際權限由管理員在 NAS 設定。",
  },
  ADMIN: {
    label: "NAS 管理員",
    info: "在 NAS 上也屬於管理員群組：預設可以管理 DSM 與所有共享資料夾。",
  },
} as const;

const sync = {
  ACTIVE: { label: "可以使用", tone: "good" },
  APPLYING: { label: "同步中", tone: "default" },
  DISABLED: { label: "已停用", tone: "muted" },
  ERROR: { label: "同步沒完成", tone: "bad" },
} as const;

function Overview({
  account,
  dsmUrl,
  smbPath,
  openPassword,
  passwordEnabled,
}: {
  account: NasAccount;
  passwordEnabled: boolean;
  dsmUrl: string | null;
  smbPath: string | null;
  openPassword: () => void;
}) {
  const active = account.status === "ACTIVE";
  const [help, setHelp] = useState(false);
  const tier = tiers[account.tier];
  return (
    <>
      <TabIntro
        info={account.linked ? "沿用原 NAS 帳號，群組與資料夾權限由 DSM 管理。" : tier.info}
      />
      <Section
        label="NAS 帳號"
        footer={
          !active
            ? `帳號${nasStatus[account.status]}，暫時無法登入 NAS。`
            : account.linked && !passwordEnabled
              ? "沿用原有 SMB 密碼，請在 DSM 管理。"
              : dsmUrl
                ? "網頁版用 Keyway 帳號直接登入。"
                : undefined
        }
      >
        <CopyRow
          icon={HardDrive}
          label="NAS 帳號"
          value={account.username}
          detail={account.linked ? "已綁定原帳號" : tier.label}
        />
        {account.linked && <ValueRow icon={Hash} label="DSM UID" value={account.nasUid ?? "—"} />}
        <ValueRow
          icon={RefreshCcw}
          label="狀態"
          value={sync[account.status].label}
          tone={sync[account.status].tone}
        />
        {dsmUrl && (
          <AppLaunchRow
            icon={ArrowUpRight}
            title="開啟 NAS 網頁版"
            action
            href={dsmUrl}
            tour="nas-account"
          />
        )}
      </Section>

      {(smbPath || passwordEnabled) && (
        <Section
          caption="在電腦上掛載"
          info="在 Finder 或檔案總管掛載資料夾前，請先連上內部網路或 VPN。SMB 密碼和 Keyway 登入分開。"
          footer={
            account.linked && passwordEnabled && !account.passwordSetAt
              ? "原有密碼仍可使用。更換後，請更新電腦上儲存的密碼。"
              : undefined
          }
        >
          {smbPath && <ServerAddress smbPath={smbPath} />}
          {passwordEnabled && account.passwordSetAt && active && (
            <SavedPassword
              key={account.userId + ":" + account.version}
              userId={account.userId}
              setAt={account.passwordSetAt}
            />
          )}
          {passwordEnabled && (
            <NavigationRow
              icon={KeyRound}
              title={account.linked || account.passwordSetAt ? "更換 SMB 密碼" : "設定 SMB 密碼"}
              value={!account.linked && !account.passwordSetAt ? "尚未設定" : undefined}
              tone="warn"
              href={viewPath({ name: "password" })}
              onNavigate={openPassword}
              tour="nas-password"
            />
          )}
          {smbPath && (
            <NavigationRow icon={BookOpen} title="掛載步驟" onClick={() => setHelp(true)} />
          )}
        </Section>
      )}
      {smbPath && (
        <FlowDialog
          open={help}
          onClose={() => setHelp(false)}
          title="掛載 NAS 資料夾"
          description="依電腦的系統連接 NAS 資料夾。"
          stepKey="mount"
        >
          <ConnectGuide smbPath={smbPath} username={account.username} />
          <div className="mt-7">
            <Section caption="連不上時">
              <li className="px-4 py-3 text-[15px] leading-relaxed">
                先確認已連上內部網路或 VPN。
              </li>
              <li className="px-4 py-3 text-[15px] leading-relaxed">
                {!passwordEnabled
                  ? "請使用原有的 SMB 密碼，忘記密碼時請聯絡 NAS 管理員。"
                  : "請使用 SMB 密碼，忘記密碼時可在這一頁更換。"}
              </li>
              <li className="px-4 py-3 text-[15px] leading-relaxed">
                帳號狀態要是「可以使用」才能掛載；「同步中」通常幾分鐘內完成，「同步沒完成」請找管理員。
              </li>
            </Section>
          </div>
        </FlowDialog>
      )}
    </>
  );
}

/** The share's address in the form the visitor's system takes (說明 lists both forms). */
function ServerAddress({ smbPath }: { smbPath: string }) {
  const [os] = useState(visitorDesktopOs);
  const target = parseSmbPath(smbPath);
  const value = target ? smbAddress(os, target) : smbPath;
  return <CopyRow icon={FolderOpen} label="伺服器位址" value={value} />;
}

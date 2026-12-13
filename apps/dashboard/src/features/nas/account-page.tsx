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
import { FlowDialog } from "@/components/flow-dialog";
import { InsetGroup, Row } from "@/components/inset-group";
import { DataState, EmptyState } from "@/components/page-layout";
import { TabIntro } from "@/components/tab-intro";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
import { accountCrumbs } from "@/features/account/crumbs";
import { getMyNas, nasStatus, type NasAccount } from "./client";
import { ConnectGuide } from "./connect-guide";
import { CopyButton } from "./copy-button";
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
 * 個人資料 › NAS 帳號 (a tab of the account section, whose header names it). A hero shows the account and the normal way in (single sign-on); mounting
 * folders (SMB) and its separate password follow, and the password has its own page because
 * it signs in on its own.
 */
export function NasAccountPage() {
  const [resource, reload] = useResource(getMyNas, ["nas", "me"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  if (resource.status !== "ready")
    return (
      <DataState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
      />
    );
  const data = resource.value;
  const account = data.account;
  return (
    <ViewTransition viewKey={viewPath(view)} depth={view.name === "overview" ? 0 : 1}>
      {view.name === "password" && account && !account.linked && data.configured ? (
        <PasswordView
          account={account}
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
              smbPath={data.smbPath}
              openPassword={() => go({ name: "password" })}
            />
          )}
        </>
      )}
    </ViewTransition>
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
}: {
  account: NasAccount;
  dsmUrl: string | null;
  smbPath: string | null;
  openPassword: () => void;
}) {
  const active = account.status === "ACTIVE";
  const tier = tiers[account.tier];
  return (
    <>
      <TabIntro>
        {account.linked ? "沿用原 NAS 帳號，群組與資料夾權限由 DSM 管理。" : tier.info}
      </TabIntro>
      <InsetGroup
        label="NAS 帳號"
        footnote={
          account.linked
            ? "沿用原有 SMB 密碼，請在 DSM 管理。"
            : active
              ? dsmUrl
                ? "網頁版用 Keyway 帳號直接登入。"
                : undefined
              : `帳號${nasStatus[account.status]}，暫時無法登入 NAS。`
        }
      >
        <Row
          icon={HardDrive}
          label={<span className="font-mono">{account.username}</span>}
          detail={account.linked ? "已綁定原帳號" : tier.label}
          trailing={<CopyButton value={account.username} label="NAS 帳號" />}
        />
        {account.linked && <Row icon={Hash} label="DSM UID" value={account.nasUid ?? "—"} />}
        <Row
          icon={RefreshCcw}
          label="狀態"
          value={sync[account.status].label}
          tone={sync[account.status].tone}
        />
        {dsmUrl && (
          <Row icon={ArrowUpRight} label="開啟 NAS 網頁版" action href={dsmUrl} external />
        )}
      </InsetGroup>

      {smbPath && (
        <Mounting smbPath={smbPath} username={account.username} linked={account.linked} />
      )}

      {!account.linked && (
        <InsetGroup
          caption="SMB 密碼"
          info="只用於掛載資料夾，和 Keyway 登入分開。設定後可用 Passkey 加密保存，之後在這裡再次查看。"
        >
          {account.passwordSetAt && account.status === "ACTIVE" && (
            <li>
              <SavedPassword userId={account.userId} setAt={account.passwordSetAt} />
            </li>
          )}
          <Row
            icon={KeyRound}
            label={account.passwordSetAt ? "更換 SMB 密碼" : "設定 SMB 密碼"}
            value={account.passwordSetAt ? undefined : "尚未設定"}
            tone="warn"
            href={viewPath({ name: "password" })}
            onNavigate={openPassword}
          />
        </InsetGroup>
      )}
    </>
  );
}

/**
 * The share's address as the visitor's system takes it, and the steps to mount it (in-app 說明,
 * behind the row) instead of every system's steps written out on the page.
 */
function Mounting({
  smbPath,
  username,
  linked,
}: {
  smbPath: string;
  username: string;
  linked: boolean;
}) {
  const [help, setHelp] = useState(false);
  const [os] = useState(visitorDesktopOs);
  const target = parseSmbPath(smbPath);
  const address = target ? smbAddress(os, target) : smbPath;
  return (
    <>
      <InsetGroup
        caption="在電腦上掛載"
        info="在 Finder 或檔案總管使用 NAS 的資料夾（SMB），需要內部網路或 VPN。SMB 密碼和 Keyway 登入分開。"
      >
        <Row
          icon={FolderOpen}
          label="伺服器位址"
          value={<code className="font-mono text-[14px]">{address}</code>}
          trailing={<CopyButton value={address} label="伺服器位址" />}
        />
        <Row icon={BookOpen} label="掛載步驟" chevron onClick={() => setHelp(true)} />
      </InsetGroup>
      <FlowDialog
        open={help}
        onClose={() => setHelp(false)}
        title="掛載 NAS 資料夾"
        description="依電腦的系統連接 NAS 資料夾。"
        stepKey="mount"
      >
        <ConnectGuide smbPath={smbPath} username={username} />
        <div className="mt-7">
          <InsetGroup caption="連不上時">
            <li className="px-4 py-3 text-[15px] leading-relaxed">先確認已連上內部網路或 VPN。</li>
            <li className="px-4 py-3 text-[15px] leading-relaxed">
              {linked
                ? "請使用原有的 SMB 密碼，忘記密碼時請聯絡 NAS 管理員。"
                : "請使用 SMB 密碼，忘記密碼時可在這一頁更換。"}
            </li>
            <li className="px-4 py-3 text-[15px] leading-relaxed">
              帳號狀態要是「可以使用」才能掛載；「同步中」通常幾分鐘內完成，「同步沒完成」請找管理員。
            </li>
          </InsetGroup>
        </div>
      </FlowDialog>
    </>
  );
}

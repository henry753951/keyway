import { PasskeyIcon } from "@/components/passkey-icon";
import {
  CalendarPlus,
  Clock,
  Cloud,
  KeyRound,
  PencilLine,
  Plus,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { getPasskeys, renamePasskey, revokePasskey } from "@/api/client";
import type { Passkey } from "@/api/contract";
import type { Crumb } from "@/components/breadcrumbs";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup, Row } from "@/components/inset-group";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { EmptyState, Notice, PageHeader } from "@/components/page-layout";
import { Field, SaveBar, settingsInput } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatShortDate } from "@/lib/format-date";
import { useNestedPages } from "@/lib/nested-pages";
import { securityCrumbs } from "../crumbs";

/** What to call a Passkey: the owner's name, else its known source, else a neutral label. */
export function passkeyTitle(passkey: Passkey): string {
  return passkey.nickname ?? passkey.provider?.name ?? "未命名的 Passkey";
}

const NICKNAME_MAX = 40;
const BASE = "/security/passkeys";

type View =
  | { name: "list" }
  | { name: "passkey"; id: string }
  | { name: "rename"; id: string; created?: boolean };

function parseView(pathname: string): View {
  const [id, section] = pathname.slice(BASE.length).split("/").filter(Boolean);
  if (id && /^[0-9a-f-]{36}$/.test(id))
    return section === "name"
      ? // `?new=1`: just added, so the page offers 略過 (it survives the section's remount).
        { name: "rename", id, created: new URLSearchParams(window.location.search).has("new") }
      : { name: "passkey", id };
  return { name: "list" };
}
function viewPath(view: View): string {
  if (view.name === "list") return BASE;
  if (view.name === "rename") return `${BASE}/${view.id}/name${view.created ? "?new=1" : ""}`;
  return `${BASE}/${view.id}`;
}
const depth = (view: View) => (view.name === "list" ? 0 : view.name === "passkey" ? 1 : 2);

/**
 * The signed-in person's Passkeys: a short list, one page per Passkey (facts, rename, revoke)
 * and a rename page. Adding or revoking asks for re-verification first.
 */
export function PasskeysPage() {
  const [passkeys, reload] = useResource(getPasskeys, ["account", "passkeys"], false, true);
  const { view, go, replace, back } = useNestedPages(parseView, viewPath);
  const reauth = useReauth();
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<Passkey | null>(null);
  const [working, setWorking] = useState(false);

  async function add() {
    if (registering) return;
    setRegistering(true);
    setError("");
    try {
      const created = await reauth(registerPasskey);
      reload();
      // Offer a name straight away, so the new Passkey is recognisable later.
      go({ name: "rename", id: created.id, created: true });
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
    } finally {
      setRegistering(false);
    }
  }

  async function revoke() {
    if (!revoking || working) return;
    setWorking(true);
    try {
      await reauth(() => revokePasskey(revoking.id));
      toast.success("已撤銷，不能再用它登入");
      replace({ name: "list" });
      reload();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法撤銷 Passkey。"));
    } finally {
      setRevoking(null);
      setWorking(false);
    }
  }

  if (passkeys.status !== "ready")
    return (
      <PageState
        status={passkeys.status}
        message={passkeys.status === "error" ? passkeys.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton rows={2} />}
      />
    );
  const items = passkeys.value;
  const passkey = "id" in view ? items.find((item) => item.id === view.id) : undefined;
  // 帳號安全 › Passkey › …: the Passkey crumb goes back through history when we came from it.
  const crumbs = (...levels: { label: string; href: string; onNavigate?: () => void }[]) =>
    securityCrumbs(
      { label: "Passkey", href: BASE, onNavigate: () => back({ name: "list" }) },
      ...levels,
    );
  const addRow = (
    <Row
      icon={Plus}
      label={registering ? "新增中…" : "新增 Passkey"}
      action
      busy={registering}
      onClick={() => void add()}
    />
  );

  let content: React.ReactNode;
  if ("id" in view && !passkey)
    content = (
      <>
        <PageHeader
          breadcrumbs={crumbs({ label: "找不到", href: viewPath(view) })}
          title="Passkey"
        />
        <EmptyState
          title="找不到這把 Passkey，可能已撤銷。"
          action={
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => replace({ name: "list" })}
            >
              回到 Passkey
            </Button>
          }
        />
      </>
    );
  else if (view.name === "passkey" && passkey)
    content = (
      <>
        <PageHeader
          breadcrumbs={crumbs({ label: passkeyTitle(passkey), href: viewPath(view) })}
          title={passkeyTitle(passkey)}
          description={passkey.nickname && passkey.provider ? passkey.provider.name : undefined}
        />
        <InsetGroup
          caption="資訊"
          info="來源依註冊時回報的型號辨識，只供辨識。「已備份」是保存它的服務（例如 iCloud 鑰匙圈）回報的狀態。"
        >
          <Row
            icon={passkey.deviceType === "multiDevice" ? Cloud : Smartphone}
            label="類型"
            value={passkey.deviceType === "multiDevice" ? "可同步" : "只在這台裝置"}
          />
          <Row icon={KeyRound} label="備份" value={passkey.backedUp ? "已備份" : "未回報"} />
          <Row icon={CalendarPlus} label="建立" value={formatDate(passkey.createdAt)} />
          <Row
            icon={Clock}
            label="上次使用"
            value={passkey.lastUsedAt ? formatDate(passkey.lastUsedAt) : "還沒用過"}
          />
        </InsetGroup>
        <InsetGroup label="名稱">
          <Row
            icon={PencilLine}
            label="名稱"
            value={passkey.nickname ?? "未命名"}
            tone={passkey.nickname ? "default" : "muted"}
            href={viewPath({ name: "rename", id: passkey.id })}
            onNavigate={() => go({ name: "rename", id: passkey.id })}
          />
        </InsetGroup>
        <InsetGroup label="撤銷">
          <Row
            icon={Trash2}
            label="撤銷這把 Passkey"
            destructive
            onClick={() => setRevoking(passkey)}
          />
        </InsetGroup>
      </>
    );
  else if (view.name === "rename" && passkey)
    content = (
      <RenameView
        key={passkey.id}
        passkey={passkey}
        created={Boolean(view.created)}
        crumbs={crumbs(
          {
            label: passkeyTitle(passkey),
            href: viewPath({ name: "passkey", id: passkey.id }),
            onNavigate: () => back({ name: "passkey", id: passkey.id }),
          },
          { label: "名稱", href: viewPath(view) },
        )}
        onSave={async (nickname) => {
          await renamePasskey(passkey.id, nickname);
          reload();
          toast.success(nickname ? `已命名為「${nickname}」` : "已清除名稱");
          replace({ name: "passkey", id: passkey.id });
        }}
      />
    );
  else
    content = (
      <>
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        <InsetGroup
          label="Passkey"
          footnote={
            items.length > 0 ? "撤銷不會登出已登入的裝置。" : "用 Passkey 登入，不必等驗證碼。"
          }
        >
          {items.map((item) => (
            <Row
              key={item.id}
              icon={PasskeyIcon}
              label={passkeyTitle(item)}
              detail={item.lastUsedAt ? `上次使用 ${formatShortDate(item.lastUsedAt)}` : "還沒用過"}
              href={viewPath({ name: "passkey", id: item.id })}
              onNavigate={() => go({ name: "passkey", id: item.id })}
            />
          ))}
          {addRow}
        </InsetGroup>
      </>
    );

  return (
    <>
      <ViewTransition viewKey={viewPath(view)} depth={depth(view)}>
        {content}
      </ViewTransition>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        destructive
        busy={working}
        onConfirm={() => void revoke()}
        title={revoking ? `撤銷「${passkeyTitle(revoking)}」？` : "撤銷這把 Passkey？"}
        description="之後不能再用它登入；已登入的裝置不受影響。"
        confirmLabel="撤銷 Passkey"
      />
    </>
  );
}

function RenameView({
  passkey,
  created,
  crumbs,
  onSave,
}: {
  passkey: Passkey;
  created: boolean;
  crumbs: Crumb[];
  onSave: (nickname: string | null) => Promise<void>;
}) {
  const [name, setName] = useState(passkey.nickname ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const tooLong = [...trimmed].length > NICKNAME_MAX;
  const changed = trimmed !== (passkey.nickname ?? "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || tooLong) return;
    setBusy(true);
    setError("");
    try {
      await onSave(trimmed || null);
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法儲存名稱。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <PageHeader
        breadcrumbs={crumbs}
        title={created ? "幫它取個名字" : "名稱"}
        description="只給你自己辨識。留空會用來源名稱。"
      />
      <Field id="passkey-name" label="名稱">
        <Input
          id="passkey-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={passkey.provider?.name ?? "例如：iPhone"}
          autoComplete="off"
          className={settingsInput}
        />
      </Field>
      {tooLong && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          最多 {NICKNAME_MAX} 個字
        </p>
      )}
      <SaveBar
        label={created && !changed ? "略過" : "儲存"}
        busy={busy}
        disabled={tooLong || (!created && !changed)}
        error={error}
      />
    </form>
  );
}

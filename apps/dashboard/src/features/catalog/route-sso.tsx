import { KeyRound, Link2Off, Plus, Power, ShieldCheck, UsersRound } from "lucide-react";
import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import { disableApplication, enableApplication } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { InsetGroup, Row, ToggleRow } from "@/components/inset-group";
import { toast } from "sonner";
import { linkRouteSso, unlinkRouteSso } from "@/features/app-routes/client";
import { routeErrorMessage } from "@/features/app-routes/components/shared";
import { roleText, SelectRows } from "@/features/applications/components/app-shared";
import { entryView, type CatalogView } from "./views";

type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

const NEW = "new";

/**
 * 單一登入 on a route's entry. Linked: the sign-in app's settings, who may sign in and whether it
 * is on, all under this one entry, and a way to separate them again. Not linked: attach an
 * existing OIDC/SAML app, or create one prefilled from the route.
 */
export function RouteSso({
  entryId,
  routeId,
  linkedId,
  linked,
  candidates,
  busy,
  hrefOf,
  go,
  run,
  reload,
}: {
  /** The route's app: the entry whose pages these are. */
  entryId: string;
  /** The route itself, for linking. */
  routeId: string;
  /** The linked app's ID, from the route's app. */
  linkedId: string | null;
  /** The linked app, when the viewer manages it too. */
  linked: AdminApp | undefined;
  /** OIDC/SAML apps the viewer may attach. */
  candidates: AdminApp[];
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  run: Run;
  reload: () => void;
}) {
  const [confirm, setConfirm] = useState<"unlink" | "enable" | "disable" | null>(null);
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState<string>(NEW);
  const [pickError, setPickError] = useState("");
  const [linking, setLinking] = useState(false);
  const id = linkedId ?? "";

  if (!linkedId)
    return (
      <InsetGroup
        caption="單一登入"
        info="服務本身也用 Keyway 帳號登入時，把它的 OIDC／SAML 應用附加在這裡，入口只顯示這一項。"
      >
        <Row
          icon={Plus}
          label="附加單一登入"
          action
          disabled={busy}
          onClick={() => {
            if (candidates.length === 0) return go({ name: "sso-new", id: entryId });
            setChoice(candidates[0]!.id);
            setPickError("");
            setPicking(true);
          }}
        />
        <EditSheet
          open={picking}
          onOpenChange={setPicking}
          title="附加單一登入"
          submitLabel={choice === NEW ? "下一步" : "附加"}
          busy={linking}
          error={pickError}
          onSubmit={async () => {
            if (choice === NEW) {
              setPicking(false);
              return go({ name: "sso-new", id: entryId });
            }
            setLinking(true);
            setPickError("");
            try {
              await linkRouteSso(routeId, choice);
              toast.success(
                `已附加「${candidates.find((app) => app.id === choice)?.name ?? "單一登入"}」`,
              );
              setPicking(false);
              reload();
            } catch (error) {
              setPickError(routeErrorMessage(error, "附加失敗，請再試一次。"));
            } finally {
              setLinking(false);
            }
          }}
        >
          <InsetGroup inset label="單一登入">
            <SelectRows
              name="route-sso"
              value={choice}
              onChange={setChoice}
              options={[
                ...candidates.map((app) => ({
                  value: app.id,
                  label: app.name,
                  detail: app.type === "OIDC" ? (app.oidcClientId ?? "OIDC") : `SAML · ${app.slug}`,
                  icon: app.type === "OIDC" ? KeyRound : ShieldCheck,
                })),
                { value: NEW, label: "建立新的", detail: "從這個自架服務帶入", icon: Plus },
              ]}
            />
          </InsetGroup>
        </EditSheet>
      </InsetGroup>
    );

  return (
    <InsetGroup
      caption="單一登入"
      info="服務用這個應用向 Keyway 登入。入口只顯示這個自架服務；登入資格照這裡的設定另外檢查。"
      footnote={linked ? undefined : "設定由管理員管理。"}
    >
      {linked ? (
        <>
          <Row
            icon={linked.type === "OIDC" ? KeyRound : ShieldCheck}
            label={`${linked.type} 設定`}
            value={linked.type === "OIDC" ? (linked.oidcClientId ?? "Client ID") : "metadata"}
            href={hrefOf(entryView(entryId, "sso"))}
            onNavigate={() => go(entryView(entryId, "sso"))}
          />
          <Row
            icon={UsersRound}
            label="誰能登入"
            value={roleText(linked.roles)}
            href={hrefOf({ name: "sso-access", id: entryId })}
            onNavigate={() => go({ name: "sso-access", id: entryId })}
          />
          <ToggleRow
            icon={Power}
            label="允許登入"
            detail={linked.enabled ? undefined : "已停用"}
            checked={linked.enabled}
            disabled={busy}
            onChange={(next) => setConfirm(next ? "enable" : "disable")}
          />
        </>
      ) : (
        <Row icon={KeyRound} label="單一登入" value="已附加" />
      )}
      <Row
        icon={Link2Off}
        label="解除連結"
        action
        disabled={busy}
        onClick={() => setConfirm("unlink")}
      />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        destructive={confirm === "disable"}
        busy={busy}
        title={
          confirm === "unlink"
            ? `解除單一登入${linked ? `「${linked.name}」` : ""}的連結？`
            : confirm === "enable"
              ? "允許用 Keyway 登入？"
              : "停止用 Keyway 登入？"
        }
        description={
          confirm === "unlink"
            ? "它變回應用目錄裡的獨立應用，設定與憑證不變。"
            : confirm === "enable"
              ? "伺服器會再檢查一次 SSO 設定。"
              : "服務之後無法再用 Keyway 登入；自架服務照常運作。"
        }
        confirmLabel={confirm === "unlink" ? "解除連結" : confirm === "enable" ? "允許" : "停止"}
        onConfirm={async () => {
          const done =
            confirm === "unlink"
              ? await run(() => unlinkRouteSso(routeId), "已解除連結", "解除失敗，請再試一次。")
              : confirm === "enable"
                ? await run(
                    () => enableApplication(id),
                    "已允許登入",
                    "啟用失敗，請檢查 SSO 設定。",
                  )
                : await run(() => disableApplication(id), "已停止登入", "停用失敗，請再試一次。");
          if (done) setConfirm(null);
        }}
      />
    </InsetGroup>
  );
}

import {
  BookOpen,
  CalendarClock,
  Globe,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  ListOrdered,
  Plus,
  Power,
  Route as RouteIcon,
  Tag,
  UserRound,
  UsersRound,
  Wrench,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup, Row, ToggleRow } from "@/components/inset-group";
import { EmptyState } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { GATEWAY_DOCS_PATH } from "@/features/integration-docs/link";
import { AppLinks } from "@/features/applications/components/app-links";
import { CopyRow, roleText, typeNote } from "@/features/applications/components/app-shared";
import { formatDate } from "@/lib/format-date";
import { AppLink } from "@/lib/navigate";
import { hostOf, kindLabel, kindMeta, kindOf } from "./model";
import { entryView, type CatalogView, type SettingPage } from "./views";

type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

/** Kinds whose own switch turns them on and off (a route's is on the route, NAS's in NAS). */
export const hasOwnSwitch = (app: AdminApp) => {
  const kind = kindOf(app);
  return kind === "bookmark" || kind === "sso" || kind === "gateway";
};

/**
 * 概覽 of an app: whether it is on, then what it is at a glance. Every fact that can change
 * opens the page where it changes.
 */
export function AppOverview({
  app,
  console,
  busy,
  hrefOf,
  go,
  onEnable,
  onDisable,
}: {
  app: AdminApp;
  /** 管理主控台: owners and the NAS settings are shown. */
  console: boolean;
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  onEnable: () => Promise<boolean>;
  onDisable: () => Promise<boolean>;
}) {
  const [confirm, setConfirm] = useState<"enable" | "disable" | null>(null);
  const kind = kindOf(app);
  const link = (view: CatalogView) => ({ href: hrefOf(view), onNavigate: () => go(view) });
  const section = (name: SettingPage): CatalogView => ({
    name: "section",
    id: app.id,
    section: name,
  });
  return (
    <>
      {kind === "nas" && <NasNotice console={console} />}

      {hasOwnSwitch(app) && (
        <InsetGroup
          caption="狀態"
          info="停用後不出現在我的應用，也不能經入口登入。"
          footnote={
            kind === "sso" && !app.enabled ? (
              <>
                草稿。先完成
                <AppLink
                  {...link(entryView(app.id, "sso"))}
                  className="text-link underline-offset-4 hover:underline"
                >
                  登入設定
                </AppLink>
                再啟用。
              </>
            ) : undefined
          }
        >
          <ToggleRow
            icon={Power}
            label="啟用"
            detail={app.enabled ? undefined : "草稿"}
            checked={app.enabled}
            busy={busy && confirm === null}
            disabled={busy}
            onChange={(next) => setConfirm(next ? "enable" : "disable")}
          />
        </InsetGroup>
      )}

      <InsetGroup caption="資訊">
        <Row icon={kindMeta[kind].icon} label="類型" value={kindLabel(app)} />
        <Row icon={Globe} label="網址" value={hostOf(app.url)} href={app.url} external />
        <Row icon={Tag} label="類別" value={app.category} {...link(section("basics"))} />
        <Row
          icon={app.owner?.kind === "role" ? UsersRound : UserRound}
          label="負責人"
          value={app.owner?.name ?? "管理員代管"}
        />
        <Row icon={CalendarClock} label="更新" value={formatDate(app.updatedAt)} />
      </InsetGroup>

      <InsetGroup caption="存取">
        <Row
          icon={UsersRound}
          label="誰看得到"
          value={roleText(app.directoryRoles)}
          {...link(entryView(app.id, "access"))}
        />
        {kind !== "bookmark" && (
          <Row
            icon={KeyRound}
            label="誰能登入"
            value={roleText(app.roles)}
            {...link(entryView(app.id, "access"))}
          />
        )}
        <Row
          icon={ListOrdered}
          label="列表顯示"
          value={app.listed ? "顯示" : "不顯示"}
          {...link(section("listing"))}
        />
        {app.maintenance && (
          <Row
            icon={Wrench}
            label="維護中"
            value={app.maintenance.reason}
            tone="warn"
            {...link(section("maintenance"))}
          />
        )}
      </InsetGroup>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        destructive={confirm === "disable"}
        busy={busy}
        title={confirm === "enable" ? `啟用「${app.name}」？` : `停用「${app.name}」？`}
        description={
          confirm === "enable" ? typeNote(app) : "它會從我的應用消失，也不能經入口登入。"
        }
        confirmLabel={confirm === "enable" ? "啟用" : "停用"}
        onConfirm={async () => {
          const done = await (confirm === "enable" ? onEnable() : onDisable());
          if (done) setConfirm(null);
        }}
      />
    </>
  );
}

/** The NAS app's sign-in, switch and accounts live in NAS 帳號 (管理主控台). */
export function NasNotice({ console }: { console: boolean }) {
  return (
    <InsetGroup label="NAS" footnote="NAS 的單一登入、啟用和帳號都在 NAS 帳號設定。">
      {console ? (
        <Row icon={HardDrive} label="NAS 帳號" href="/admin/nas" />
      ) : (
        <Row icon={HardDrive} label="NAS 帳號" value="由管理員設定" />
      )}
    </InsetGroup>
  );
}

/**
 * 自架服務 of an app that is not a route itself: whether a route signs in with it, and a way to give
 * the service an address of its own.
 */
export function AppRoutesTab({ app, newRouteHref }: { app: AdminApp; newRouteHref: string }) {
  const kind = kindOf(app);
  if (app.routeApplicationId)
    return (
      <EmptyState
        icon={<RouteIcon />}
        title="由另一個自架服務使用"
        description="在那個自架服務的「存取」解除連結。"
      />
    );
  return (
    <EmptyState
      icon={<RouteIcon />}
      title="沒有自架服務"
      description={
        kind === "sso"
          ? "建立自架服務後，在自架服務的「存取」附加這個應用。"
          : "要有自己的網址並要求登入，就建立一個自架服務。"
      }
      action={
        <Button asChild className="rounded-full">
          <AppLink href={newRouteHref}>
            <Plus aria-hidden />
            新增自架服務
          </AppLink>
        </Button>
      }
    />
  );
}

/**
 * 設定 of any entry: its name, listing, icon and maintenance (each its own page), the extra
 * links, what identifies it, and deletion (the existing review), last.
 */
export function EntrySettings({
  app,
  busy,
  hrefOf,
  go,
  run,
  owner,
  deletion,
}: {
  app: AdminApp;
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  run: Run;
  /** DeleteApp or DeleteRoute. */
  owner: ReactNode;
  deletion: ReactNode;
}) {
  const kind = kindOf(app);
  const page = (section: SettingPage) => {
    const view: CatalogView = { name: "section", id: app.id, section };
    return { href: hrefOf(view), onNavigate: () => go(view) };
  };
  return (
    <>
      <InsetGroup caption="入口顯示">
        <Row
          icon={Tag}
          label={kind === "route" ? "名稱與類別" : "名稱與網址"}
          value={app.name}
          {...page("basics")}
        />
        <Row
          icon={ListOrdered}
          label="列表顯示"
          value={app.listed ? "顯示" : "不顯示"}
          {...page("listing")}
        />
        <Row
          icon={ImageIcon}
          label="圖示"
          value={app.iconPreset ? "圖示庫" : app.iconId ? "已上傳" : "名稱首字"}
          {...page("icon")}
        />
        <Row
          icon={Wrench}
          label="維護資訊"
          value={app.maintenance ? "維護中" : "關閉"}
          tone={app.maintenance ? "warn" : "default"}
          {...page("maintenance")}
        />
      </InsetGroup>

      {owner}
      <AppLinks app={app} busy={busy} run={run} />

      <InsetGroup caption="識別資訊" info="建立後不能更改；需要時建立新的應用。">
        <CopyRow label="識別碼" value={app.slug} />
        {app.oidcClientId && <CopyRow label="OIDC client ID" value={app.oidcClientId} />}
      </InsetGroup>

      {kind === "route" && (
        <InsetGroup caption="整合" info="在服務中取得並驗證登入身分。">
          <Row icon={BookOpen} label="應用整合" href={GATEWAY_DOCS_PATH} />
        </InsetGroup>
      )}

      {deletion}
    </>
  );
}

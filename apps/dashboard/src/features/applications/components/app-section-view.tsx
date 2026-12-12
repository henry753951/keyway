import { IconPicker } from "./icon-picker";
import { ActionRow, Section } from "@/ui/list";
import { useDelayedPending } from "@/ui/loading";
import { DirectoryPosition } from "@/features/catalog/directory-position";
import type { IconPresetInput } from "@/api/client";
import { isApplicationRole } from "@/lib/roles";
import { Shapes, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { type AdminApp } from "@/api/contract";
import { ApplicationIcon } from "@/components/application-icon";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldRow, Footnote, InsetGroup, insetControl, ToggleRow } from "@/components/inset-group";
import { SaveBar } from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AppSection } from "../lib/views";
import { CategoryRows, RoleRows, textareaControl, type AppChanges } from "./app-shared";

const titles: Record<AppSection, string> = {
  basics: "名稱與網址",
  icon: "圖示",
  access: "存取",
  listing: "列表顯示",
  maintenance: "維護資訊",
};

/** A setting page's title, for the page around it: a route's address and sign-in live elsewhere. */
export function sectionTitle(
  app: Pick<AdminApp, "managedBy" | "type">,
  section: AppSection,
  signInOnly = false,
): string {
  const ownUrl = app.managedBy !== "app-route";
  const ownSignIn = app.type !== "BOOKMARK" && app.managedBy === null;
  if (section === "basics" && !ownUrl) return "名稱與類別";
  if (section === "access" && signInOnly) return "誰能登入";
  if (section === "access" && !ownSignIn) return "誰看得到";
  return titles[section];
}

/** What a setting page is for, behind the ⓘ next to its title. */
export const sectionInfo: Partial<Record<AppSection, string>> = {
  icon: "PNG、JPEG 或 WebP，最多 2 MiB；存成 128×128 WebP。",
  listing: "我的應用裡顯示與否和順序；不影響誰能登入。",
  maintenance: "成員會在我的應用看到原因與替代入口。",
};

const urlInfo = "HTTPS（本機可用 HTTP），不含帳密、查詢或片段。";
const sameRoles = (a: string[], b: string[]) =>
  a.length === b.length && a.every((role) => b.includes(role));

/**
 * One setting of one app, as a form; the page around it gives the title (sectionTitle).
 * `back` runs after a save (the parent page, or nothing for a form that stays on its tab).
 */
export function AppSectionView({
  app,
  section,
  categories,
  busy,
  back,
  onSave,
  onIconUpload,
  onIconPreset,
  onIconRemove,
  signInOnly = false,
  admin = false,
}: {
  app: AdminApp;
  section: AppSection;
  categories: string[];
  busy: boolean;
  back: () => void;
  onSave: (changes: AppChanges, after?: string | null) => Promise<boolean>;
  onIconUpload: (file: File) => Promise<boolean>;
  onIconPreset: (choice: IconPresetInput) => Promise<boolean>;
  onIconRemove: () => Promise<boolean>;
  /** A route's sign-in app: only who may sign in (the route decides who sees the entry). */
  signInOnly?: boolean;
  /** 管理主控台: admin-only settings such as 需要 NAS 帳號. */
  admin?: boolean;
}) {
  const [name, setName] = useState(app.name);
  const [description, setDescription] = useState(app.description);
  const [category, setCategory] = useState(app.category);
  const [url, setUrl] = useState(app.url);
  const otherRoles = app.roles.some((role) => !isApplicationRole(role));
  const otherDirectoryRoles = app.directoryRoles.some((role) => !isApplicationRole(role));
  const [roles, setRoles] = useState<string[]>(app.roles);
  const [directoryRoles, setDirectoryRoles] = useState<string[]>(app.directoryRoles);
  const [listed, setListed] = useState(app.listed);
  const [requiresNas, setRequiresNas] = useState(app.requiresNasAccount);
  const [after, setAfter] = useState<string | null>();
  const [maintenanceOn, setMaintenanceOn] = useState(app.maintenance !== null);
  const [reason, setReason] = useState(app.maintenance?.reason ?? "");
  const [alternativeUrl, setAlternativeUrl] = useState(app.maintenance?.alternativeUrl ?? "");

  // A route's address and sign-in rules belong to the route; the NAS app's to its settings.
  const ownUrl = app.managedBy !== "app-route";
  const ownSignIn = app.type !== "BOOKMARK" && app.managedBy === null;
  const nasOption = admin && ownSignIn && app.type === "OIDC";
  let changes: AppChanges = {};
  let invalid = false;
  if (section === "basics") {
    changes = {
      ...(name.trim() !== app.name ? { name: name.trim() } : {}),
      ...(description.trim() !== app.description ? { description: description.trim() } : {}),
      ...(category.trim() !== app.category ? { category: category.trim() } : {}),
      ...(ownUrl && url.trim() !== app.url ? { url: url.trim() } : {}),
    };
    invalid = !name.trim() || !category.trim() || (ownUrl && !url.trim());
  } else if (section === "access") {
    changes = {
      ...(!signInOnly && !otherDirectoryRoles && !sameRoles(directoryRoles, app.directoryRoles)
        ? { directoryRoles: directoryRoles }
        : {}),
      ...(ownSignIn && !otherRoles && !sameRoles(roles, app.roles) ? { roles: roles } : {}),
      ...(nasOption && requiresNas !== app.requiresNasAccount
        ? { requiresNasAccount: requiresNas }
        : {}),
    };
    invalid = (!signInOnly && directoryRoles.length === 0) || (ownSignIn && roles.length === 0);
  } else if (section === "listing") {
    changes = listed !== app.listed ? { listed } : {};
  } else if (section === "maintenance") {
    const next = maintenanceOn
      ? { reason: reason.trim(), alternativeUrl: alternativeUrl.trim() || null }
      : null;
    if (
      (next?.reason ?? null) !== (app.maintenance?.reason ?? null) ||
      (next?.alternativeUrl ?? null) !== (app.maintenance?.alternativeUrl ?? null)
    )
      changes = { maintenance: next };
    invalid = maintenanceOn && !reason.trim();
  }
  const changed = Object.keys(changes).length > 0 || (listed && after !== undefined);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await onSave(changes, listed ? after : undefined)) back();
  }

  if (section === "icon")
    return (
      <IconSection
        app={app}
        busy={busy}
        onUpload={onIconUpload}
        onPreset={onIconPreset}
        onRemove={onIconRemove}
      />
    );

  return (
    <form onSubmit={(event) => void submit(event)}>
      {section === "basics" && (
        <>
          <InsetGroup
            label="名稱與網址"
            footnote={ownUrl ? urlInfo : "網址跟著自架服務，在自架服務的「概覽」修改。"}
          >
            <FieldRow id="app-name" label="名稱">
              <Input
                id="app-name"
                value={name}
                maxLength={120}
                required
                onChange={(event) => setName(event.target.value)}
                className={insetControl}
              />
            </FieldRow>
            {ownUrl && (
              <FieldRow id="app-url" label="網址">
                <Input
                  id="app-url"
                  type="url"
                  inputMode="url"
                  value={url}
                  required
                  onChange={(event) => setUrl(event.target.value)}
                  className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                />
              </FieldRow>
            )}
            <FieldRow id="app-description" label="說明" stacked>
              <Textarea
                id="app-description"
                value={description}
                maxLength={500}
                rows={3}
                placeholder="選填"
                onChange={(event) => setDescription(event.target.value)}
                className={textareaControl}
              />
            </FieldRow>
          </InsetGroup>
          <CategoryRows
            id="app-category"
            value={category}
            categories={categories}
            onChange={setCategory}
          />
        </>
      )}
      {section === "access" && (
        <>
          {!signInOnly && (
            <InsetGroup
              caption="誰看得到"
              info="只決定入口顯示，不授予登入或應用內權限。"
              footnote={otherDirectoryRoles ? otherRolesNote : undefined}
            >
              <RoleRows
                name="app-directory-roles"
                value={directoryRoles}
                onChange={setDirectoryRoles}
              />
            </InsetGroup>
          )}
          {ownSignIn && (
            <InsetGroup
              caption="誰能登入"
              info="身份服務或 gateway 另外檢查；在入口隱藏不會取消登入資格。"
              footnote={otherRoles ? otherRolesNote : undefined}
            >
              <RoleRows name="app-roles" value={roles} onChange={setRoles} />
            </InsetGroup>
          )}
          {nasOption && (
            <InsetGroup footnote="登入時也要有已啟用的 NAS 帳號，並以 NAS 使用者名稱登入。">
              <ToggleRow label="需要 NAS 帳號" checked={requiresNas} onChange={setRequiresNas} />
            </InsetGroup>
          )}
          {!ownSignIn && app.type !== "BOOKMARK" && (
            <Footnote>
              {app.managedBy === "nas"
                ? "誰能登入 NAS 在 NAS 帳號設定。"
                : "誰能開啟在自架服務的「存取」設定。"}
            </Footnote>
          )}
        </>
      )}
      {section === "listing" && (
        <>
          {" "}
          <InsetGroup label="列表顯示">
            <ToggleRow label="顯示於我的應用" checked={listed} onChange={setListed} />
          </InsetGroup>
          {listed && <DirectoryPosition target={app} after={after} onChange={setAfter} />}
        </>
      )}
      {section === "maintenance" && (
        <InsetGroup
          label="維護資訊"
          footnote={app.type === "BOOKMARK" ? undefined : "要停止登入，請改用「停用」。"}
        >
          <ToggleRow label="顯示維護資訊" checked={maintenanceOn} onChange={setMaintenanceOn} />
          {maintenanceOn && (
            <>
              <FieldRow id="app-maintenance-reason" label="原因" stacked>
                <Textarea
                  id="app-maintenance-reason"
                  required
                  maxLength={500}
                  rows={3}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  className={textareaControl}
                />
              </FieldRow>
              <FieldRow id="app-alternative-url" label="替代入口">
                <Input
                  id="app-alternative-url"
                  type="url"
                  maxLength={2048}
                  placeholder="選填"
                  value={alternativeUrl}
                  onChange={(event) => setAlternativeUrl(event.target.value)}
                  className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                />
              </FieldRow>
            </>
          )}
        </InsetGroup>
      )}
      <SaveBar label="儲存" busy={busy} disabled={!changed || invalid} />
    </form>
  );
}

const otherRolesNote = "含這裡不支援的角色，儲存會覆蓋。";

function IconSection({
  app,
  busy,
  onUpload,
  onPreset,
  onRemove,
}: {
  app: AdminApp;
  busy: boolean;
  onUpload: (file: File) => Promise<boolean>;
  onPreset: (choice: IconPresetInput) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const [picking, setPicking] = useState(false);
  const [session, setSession] = useState(0);
  const [confirming, setConfirming] = useState(false);
  // An upload or removal refuses another at once; the rows grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  return (
    <>
      <div className="flex flex-col items-center px-4 pt-4 pb-8">
        <span className="scale-[1.6] py-3">
          <ApplicationIcon app={app} />
        </span>
      </div>
      <Section label="圖示" footer={app.iconId ? undefined : "沒有圖示時顯示名稱首字。"}>
        <ActionRow
          icon={Shapes}
          label={app.iconId ? "更換圖示" : "選擇圖示"}
          disabled={slow}
          onClick={() => {
            if (busy) return;
            setSession((value) => value + 1);
            setPicking(true);
          }}
        />
        {app.iconId && (
          <ActionRow
            icon={Trash2}
            label="移除圖示"
            destructive
            disabled={slow}
            onClick={() => !busy && setConfirming(true)}
          />
        )}
      </Section>
      {session > 0 && (
        <IconPicker
          key={`${session}:${app.iconId}`}
          open={picking}
          onOpenChange={setPicking}
          title="應用圖示"
          name={app.name}
          preview="app"
          current={{
            source: app.iconId
              ? `/api/v1/apps/${encodeURIComponent(app.id)}/icon?v=${app.iconId}`
              : null,
            preset: app.iconPreset,
          }}
          busy={busy}
          onPreset={onPreset}
          onUpload={onUpload}
          onRemove={onRemove}
        />
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="移除應用圖示？"
        description="我的應用會改顯示名稱首字。"
        confirmLabel="移除圖示"
        destructive
        busy={busy}
        onConfirm={() => {
          void onRemove().then((done) => done && setConfirming(false));
        }}
      />
    </>
  );
}

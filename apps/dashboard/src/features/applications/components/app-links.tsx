import { OverlaySession } from "@/ui/overlay-session";
import { isApplicationRole } from "@/lib/roles";
import { ArrowDown, ArrowUp, Link2, Plus, Shapes, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  applyIconPreset,
  createApplicationLink,
  deleteApplicationLink,
  removeIcon,
  reorderApplicationLinks,
  updateApplicationLink,
  uploadIcon,
} from "@/api/client";
import { LinkIcon, linkIconSource } from "@/components/link-icon";
import { IconPicker } from "./icon-picker";
import { type AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { FieldRow, InsetGroup, insetControl, Row, ToggleRow } from "@/components/inset-group";
import { Input } from "@/components/ui/input";
import { RoleRows, roleText } from "./app-shared";

type Link = AdminApp["links"][number];
/** Runs one change, reports it and reloads; true when it worked. */
type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

const MAX_LINKS = 10;

export const hostOf = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

/**
 * More addresses of one app (區網, 外部網址, …) shown in 我的應用 next to the main one. Each can
 * be limited to some roles; otherwise it follows who sees the app.
 */
export function AppLinks({ app, busy, run }: { app: AdminApp; busy: boolean; run: Run }) {
  // undefined: closed; null: a new link.
  const [editing, setEditing] = useState<Link | null | undefined>(undefined);
  const [picking, setPicking] = useState<Link | null>(null);
  const [session, setSession] = useState(0);
  const links = app.links;
  const open = (link: Link | null) => {
    setSession((value) => value + 1);
    setEditing(link);
  };
  const move = (index: number, by: -1 | 1) => {
    const ids = links.map((link) => link.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    void run(
      () => reorderApplicationLinks(app.id, ids),
      "已更新順序",
      "順序沒有變更，請再試一次。",
    );
  };

  const index = editing ? links.findIndex((link) => link.id === editing.id) : -1;
  return (
    <InsetGroup
      caption="連結"
      info="我的應用卡片上，主要網址之外的入口（例如區網位址）。只決定顯示，不保護目的網址。"
      footnote={links.length >= MAX_LINKS ? `最多 ${MAX_LINKS} 個。` : undefined}
    >
      {links.map((link) => (
        <Row
          key={link.id}
          {...(link.iconId
            ? { leading: <LinkIcon appId={app.id} link={link} className="size-7" /> }
            : { icon: Link2 })}
          label={link.label}
          detail={[hostOf(link.url), link.roles.length > 0 && roleText(link.roles)]
            .filter(Boolean)
            .join(" · ")}
          chevron
          onClick={() => open(link)}
        />
      ))}
      {links.length < MAX_LINKS && (
        <Row icon={Plus} label="新增連結" action disabled={busy} onClick={() => open(null)} />
      )}
      <LinkSheet
        key={session}
        app={app}
        link={index >= 0 ? links[index]! : (editing ?? null)}
        open={editing !== undefined}
        busy={busy}
        run={run}
        onMove={
          editing && links.length > 1
            ? {
                up: index > 0 ? () => move(index, -1) : undefined,
                down: index < links.length - 1 ? () => move(index, 1) : undefined,
              }
            : undefined
        }
        onOpenChange={(next) => !next && setEditing(undefined)}
        onPickIcon={() => {
          if (index < 0) return;
          setPicking(links[index]!);

          setEditing(undefined);
        }}
      />
      <OverlaySession value={picking}>
        {(picking, control) => (
          <IconPicker
            key={picking.id}
            {...control}
            onOpenChange={(next) => {
              if (next) return;
              // Back to the link's sheet, as it is now.
              const link = links.find((item) => item.id === picking.id);
              setPicking(null);
              if (link) open(link);
            }}
            title="連結圖示"
            name={picking.label}
            preview="link"
            current={{ source: linkIconSource(app.id, picking), preset: picking.iconPreset }}
            busy={busy}
            onPreset={(choice) =>
              run(
                () =>
                  applyIconPreset({ appId: app.id, linkId: picking.id }, choice, picking.iconId),
                "圖示已更新",
                "圖示沒有套用，請再試一次。",
              )
            }
            onUpload={(file) =>
              run(
                () => uploadIcon({ appId: app.id, linkId: picking.id }, file, picking.iconId),
                "圖示已更新",
                "圖示上傳失敗。",
              )
            }
            onRemove={() =>
              picking.iconId
                ? run(
                    () => removeIcon({ appId: app.id, linkId: picking.id }, picking.iconId!),
                    "圖示已移除",
                    "暫時無法移除圖示。",
                  )
                : Promise.resolve(false)
            }
          />
        )}
      </OverlaySession>
    </InsetGroup>
  );
}

function LinkSheet({
  app,
  link,
  open,
  busy,
  run,
  onMove,
  onOpenChange,
  onPickIcon,
}: {
  app: AdminApp;
  link: Link | null;
  open: boolean;
  busy: boolean;
  run: Run;
  /** Reordering, for an existing link among several. */
  onMove?: { up?: () => void; down?: () => void };
  onOpenChange: (open: boolean) => void;
  onPickIcon: () => void;
}) {
  const [label, setLabel] = useState(link?.label ?? "");
  const [url, setUrl] = useState(link?.url ?? "");
  const [inherit, setInherit] = useState(!link || link.roles.length === 0);
  const [roles, setRoles] = useState<string[]>(link?.roles ?? []);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const otherRoles = roles.some((role) => !isApplicationRole(role));
  const nextRoles = inherit ? [] : roles;
  const input = { label: label.trim(), url: url.trim(), roles: nextRoles };
  const changed =
    !link ||
    input.label !== link.label ||
    input.url !== link.url ||
    nextRoles.join() !== link.roles.join();
  const invalid = !input.label || !input.url || (!inherit && roles.length === 0);

  async function save() {
    const done = await run(
      () =>
        link
          ? updateApplicationLink(app.id, link.id, {
              ...(input.label !== link.label ? { label: input.label } : {}),
              ...(input.url !== link.url ? { url: input.url } : {}),
              ...(nextRoles.join() !== link.roles.join() ? { roles: nextRoles } : {}),
            })
          : createApplicationLink(app.id, input),
      link ? "已儲存連結" : "已新增連結",
      "連結沒有儲存，請再試一次。",
    );
    if (done) onOpenChange(false);
  }

  return (
    <>
      <EditSheet
        open={open}
        onOpenChange={onOpenChange}
        title={link ? "編輯連結" : "新增連結"}
        submitLabel="儲存"
        busy={busy}
        disabled={!changed || invalid}
        onSubmit={() => void save()}
      >
        <InsetGroup inset label="連結" footnote="區網位址可用 HTTP，其他一律 HTTPS。">
          <FieldRow id="link-label" label="名稱">
            <Input
              id="link-label"
              value={label}
              maxLength={40}
              required
              placeholder="例如：區網"
              onChange={(event) => setLabel(event.target.value)}
              className={insetControl}
            />
          </FieldRow>
          <FieldRow id="link-url" label="網址">
            <Input
              id="link-url"
              value={url}
              maxLength={2048}
              required
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="10.0.1.20:5000"
              onChange={(event) => setUrl(event.target.value)}
              className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
            />
          </FieldRow>
        </InsetGroup>
        <InsetGroup
          inset
          caption="誰看得到"
          footnote={otherRoles ? "含這裡不支援的角色，儲存會保留。" : undefined}
        >
          <ToggleRow
            label="與應用相同"
            detail={roleText(app.directoryRoles)}
            checked={inherit}
            onChange={setInherit}
          />
          {!inherit && <RoleRows name="link-roles" value={roles} onChange={setRoles} />}
        </InsetGroup>
        {link && (
          <InsetGroup inset label="管理連結">
            <Row
              icon={Shapes}
              label={link.iconId ? "更換圖示" : "選擇圖示"}
              action
              disabled={busy || changed}
              detail={changed ? "先儲存連結再選擇圖示。" : undefined}
              onClick={() => !busy && !changed && onPickIcon()}
            />
            {onMove?.up && (
              <Row icon={ArrowUp} label="往上移" action disabled={busy} onClick={onMove.up} />
            )}
            {onMove?.down && (
              <Row icon={ArrowDown} label="往下移" action disabled={busy} onClick={onMove.down} />
            )}
            <Row
              icon={Trash2}
              label="刪除連結"
              destructive
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            />
          </InsetGroup>
        )}
      </EditSheet>
      {link && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          destructive
          busy={busy}
          title={`刪除連結「${link.label}」？`}
          description="我的應用不再顯示它；目的網址不受影響。"
          confirmLabel="刪除連結"
          onConfirm={() => {
            void run(
              () => deleteApplicationLink(app.id, link.id),
              "已刪除連結",
              "連結沒有刪除，請再試一次。",
            ).then((done) => {
              if (!done) return;
              setConfirmDelete(false);
              onOpenChange(false);
            });
          }}
        />
      )}
    </>
  );
}

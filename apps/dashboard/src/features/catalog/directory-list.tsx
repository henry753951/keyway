import { groupBySection } from "@/lib/application-category";
import { Plus } from "lucide-react";
import type { AdminApp } from "@/api/contract";
import { ListToolbar } from "@/components/list-toolbar";
import { RefreshButton } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { useListQuery } from "@/hooks/use-list-query";
import { CatalogRows, PlainEmpty, RowGroup, type CatalogRow } from "./catalog-rows";
import {
  catalogEntries,
  directoryDefaults,
  directorySorts,
  filterApps,
  hostOf,
  isFiltered,
  kindFilters,
  kindLabel,
  kindMeta,
  kindOf,
  ownerFilters,
  type DirectoryQuery,
} from "./model";

/** One entry as a list row: kind as a quiet column, its address, then what needs noticing. */
export function entryRow(
  app: AdminApp,
  options: { href: string; viewerId: string; showOwner: boolean },
): CatalogRow {
  const kind = kindOf(app);
  const status: CatalogRow["status"] = [];
  if (app.maintenance) status.push({ label: "維護中", tone: "warn" });
  if (!app.enabled) status.push({ label: "未啟用" });
  else if (!app.listed) status.push({ label: "不顯示於列表" });
  return {
    id: app.id,
    href: options.href,
    icon: kindMeta[kind].icon,
    iconClass: kindMeta[kind].text,
    title: app.name,
    address: hostOf(app.url),
    detail:
      app.owner &&
      (app.owner.kind === "role" || (options.showOwner && app.owner.id !== options.viewerId))
        ? app.owner.name
        : undefined,
    columns: [
      kind === "sso" ? { label: kindMeta.sso.label, sub: app.type } : { label: kindLabel(app) },
    ],
    status,
    muted: !app.enabled,
  };
}

/** Unknown values in a shared URL fall back to the defaults instead of hiding everything. */
function normalize(
  query: DirectoryQuery,
  kinds: { value: string }[],
  owners: { value: string }[],
): DirectoryQuery {
  const known = (value: string, options: readonly { value: string }[], fallback: string) =>
    options.some((option) => option.value === value) ? value : fallback;
  return {
    ...query,
    kind: known(query.kind, kinds, "all"),
    sso: known(query.sso, ssoOptions, "all"),
    owner: known(query.owner, owners, "all"),
    sort: known(query.sort, directorySorts, "category"),
  };
}

const ssoOptions = [
  { value: "all", label: "所有登入方式" },
  { value: "yes", label: "用 Keyway 登入" },
  { value: "no", label: "不經登入" },
];

/**
 * 應用目錄 (管理主控台, every entry) and 我的應用 (我的工作區, one's own): 書籤, 單一登入, 自架服務
 * and NAS in one list with search, type / 登入 / 負責人 filters and sort, all in the URL. Sorted
 * by category it is grouped by the shared categories. Every row opens the same entry page.
 */
export function DirectoryList({
  apps,
  viewer,
  hrefOf,
  open,
  create,
  reload,
  refreshing,
}: {
  apps: AdminApp[];
  /** `isAdmin`: the console's view (every entry, owners shown and filterable). */
  viewer: { id: string; isAdmin: boolean };
  hrefOf: (id: string) => string;
  open: (id: string) => void;
  create: () => void;
  reload: () => void;
  refreshing?: boolean;
}) {
  // A route and its sign-in app are one row.
  const entries = catalogEntries(apps);
  const owners = viewer.isAdmin ? ownerFilters(entries, viewer.id) : [];
  const [raw, setQuery] = useListQuery(directoryDefaults);
  const kinds = kindFilters(entries);
  const query = normalize(viewer.isAdmin ? raw : { ...raw, owner: "all" }, kinds, owners);
  const shown = filterApps(entries, query);
  const groups = query.sort === "category" ? groupBySection(shown) : null;
  const term = query.q.trim();
  const rows = (items: AdminApp[], label: string) => (
    <CatalogRows
      label={label}
      columnWidths={["md:w-32"]}
      onOpen={open}
      rows={items.map((app) =>
        entryRow(app, { href: hrefOf(app.id), viewerId: viewer.id, showOwner: viewer.isAdmin }),
      )}
    />
  );

  if (apps.length === 0)
    return (
      <div>
        <PlainEmpty
          title={viewer.isAdmin ? "還沒有應用" : "你還沒有建立應用"}
          hint="新的應用先是未啟用的草稿。"
          action={
            <Button className="rounded-full" onClick={create}>
              <Plus />
              新增第一個應用
            </Button>
          }
        />
      </div>
    );

  return (
    <div>
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: viewer.isAdmin ? "搜尋名稱、網址或負責人" : "搜尋名稱或網址",
        }}
        filters={[
          ...(kinds.length > 2
            ? [
                {
                  label: "類型",
                  value: query.kind,
                  options: kinds,
                  onChange: (kind: string) => setQuery({ kind }),
                },
              ]
            : []),
          {
            label: "登入方式",
            value: query.sso,
            options: ssoOptions,
            onChange: (sso) => setQuery({ sso }),
          },
          ...(viewer.isAdmin
            ? [
                {
                  label: "負責人",
                  value: query.owner,
                  options: owners,
                  onChange: (owner: string) => setQuery({ owner }),
                },
              ]
            : []),
        ]}
        sort={{
          value: query.sort,
          options: [...directorySorts],
          onChange: (sort) => setQuery({ sort }),
        }}
        trailing={<RefreshButton onClick={reload} refreshing={refreshing} />}
      />
      <p className="sr-only" aria-live="polite">
        顯示 {shown.length} 個應用
      </p>
      {shown.length === 0 ? (
        <PlainEmpty
          title={term ? `找不到「${term}」` : "沒有符合的應用"}
          hint={
            query.owner === "mine"
              ? "你建立的應用裡沒有符合的。"
              : term && !isFiltered({ ...query, q: "" })
                ? "名稱和網址都沒有這幾個字。"
                : "換個關鍵字或篩選條件看看。"
          }
          action={
            isFiltered(query) && (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ ...directoryDefaults, sort: query.sort })}
              >
                清除篩選
              </Button>
            )
          }
        />
      ) : groups ? (
        groups.map(({ key, title: category, items }) => {
          return (
            <RowGroup key={key} title={category} count={items.length}>
              {rows(items, category)}
            </RowGroup>
          );
        })
      ) : (
        <RowGroup title={query.sort === "updated" ? "最近更新" : "依名稱"} count={shown.length}>
          {rows(shown, "應用")}
        </RowGroup>
      )}
    </div>
  );
}

import { groupBySection, sectionTitle } from "@/lib/application-category";
import { Ellipsis, LayoutGrid, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  getApps,
  getDirectorySettings,
  recordAppOpen,
  setAppFavorite,
  setShowRecentApps,
} from "@/api/client";
import type { DirectoryApp } from "@/api/contract";
import { InsetGroup } from "@/components/inset-group";
import { ListToolbar } from "@/components/list-toolbar";
import { EmptyState, PageHeader } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useGettingStarted } from "@/features/getting-started/setup-card";
import { useListQuery } from "@/hooks/use-list-query";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { AppRow } from "../components/app-row";
import { AttentionStrip } from "../components/attention-strip";

const all = "全部";
/** Search and category in the URL (`/?q=git&category=研究工具`), so back keeps them. */
const launcherDefaults = { q: "", category: all };

/**
 * 應用, the home page: the signed-in person's launcher. What waits on them first (only when
 * something does), then pinned (收藏) and recent apps, then every app by category; search and
 * the category filter live in the URL. The list re-reads on focus, so there is no refresh
 * button; 顯示最近使用 sits in the ⋯ menu.
 */
export function AppsPage() {
  const setup = useGettingStarted();
  const [resource, reload] = useResource(getApps, ["apps"], true);
  const [list, setList] = useListQuery(launcherDefaults);
  const query = list.q;
  const [savingId, setSavingId] = useState<string | null>(null);
  const [settings, reloadSettings] = useResource(getDirectorySettings, [
    "me",
    "directory-settings",
  ]);
  const [recentOverride, setRecentOverride] = useState<boolean | null>(null);
  const showRecent =
    recentOverride ?? (settings.status === "ready" ? settings.value.showRecent : true);
  const apps = resource.status === "ready" ? resource.value : [];
  const categories = [all, ...new Set(groupBySection(apps).map((group) => group.title))];
  // A category that is gone (or a mistyped link) shows everything.
  const category = categories.includes(list.category) ? list.category : all;
  const term = query.trim().toLocaleLowerCase();
  const filtered = apps.filter(
    (app) =>
      (category === all || sectionTitle(app) === category) &&
      (!term ||
        `${app.name} ${app.description} ${app.category} ${app.owner?.name ?? ""}`
          .toLocaleLowerCase()
          .includes(term)),
  );
  const groups = groupBySection(filtered);
  const favorites = filtered.filter((app) => app.favorite);
  const recent = filtered
    .filter((app) => app.lastOpenedAt !== null)
    .sort((a, b) => b.lastOpenedAt!.localeCompare(a.lastOpenedAt!))
    .slice(0, 6);

  async function toggleRecent(next: boolean) {
    setRecentOverride(next);
    try {
      await setShowRecentApps(next);
      reloadSettings();
    } catch (error) {
      setRecentOverride(null);
      toast.error(errorMessage(error, "設定未儲存，請重試。"));
    }
  }

  async function favorite(app: DirectoryApp) {
    if (savingId) return;
    setSavingId(app.id);
    try {
      await setAppFavorite(app.id, !app.favorite);
      reload();
    } catch (error) {
      toast.error(errorMessage(error, "收藏未儲存，請重試。"));
    } finally {
      setSavingId(null);
    }
  }

  /** One inset group per section (收藏, 最近使用, a category); `key` keeps each list apart. */
  function group(caption: string, items: DirectoryApp[], key = caption) {
    return (
      <InsetGroup key={key} caption={caption}>
        {items.map((app) => (
          <AppRow
            key={app.id}
            app={app}
            saving={savingId !== null}
            onFavorite={() => void favorite(app)}
            onOpen={() => {
              void recordAppOpen(app.id)
                .then(reload)
                .catch(() => toast.error("最近使用未儲存；應用仍可正常開啟。"));
            }}
          />
        ))}
      </InsetGroup>
    );
  }

  return (
    <>
      <PageHeader
        title="應用"
        refreshing={resource.status === "ready" && resource.refreshing}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="我的應用選項"

              className="grid size-10 place-items-center rounded-full text-primary hover:bg-muted data-[state=open]:bg-muted"
            >
              <Ellipsis className="size-5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {setup.menu}
              <DropdownMenuCheckboxItem
                checked={showRecent}
                onCheckedChange={(next) => void toggleRecent(next === true)}
              >
                顯示最近使用
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      {setup.screen}
      {resource.status !== "ready" ? (
        <PageState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          skeleton={<ListSkeleton rows={4} />}
        />
      ) : (
        <>
          <ListToolbar
            className="mb-4"
            search={{
              value: query,
              onChange: (q) => setList({ q }),
              placeholder: "搜尋應用名稱或用途",
            }}
            filters={
              categories.length > 2
                ? [
                    {
                      label: "依類別篩選",
                      value: category,
                      options: categories.map((name) => ({ value: name, label: name })),
                      onChange: (next) => setList({ category: next }),
                    },
                  ]
                : []
            }
          />
          {!query && category === all && setup.card}
          {!query && category === all && <AttentionStrip />}
          <p className="sr-only" aria-live="polite">
            顯示 {filtered.length} 個應用
          </p>
          {apps.length === 0 ? (
            <EmptyState icon={<LayoutGrid />} title="還沒有可用的應用" />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Search />}
              title={term ? `找不到「${query.trim()}」` : "沒有符合的應用"}
              action={
                <Button
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => setList(launcherDefaults)}
                >
                  清除篩選
                </Button>
              }
            />
          ) : (
            <>
              {favorites.length > 0 && group("收藏", favorites)}
              {showRecent && recent.length > 0 && group("最近使用", recent)}
              {groups.map(({ title, items, key }) => group(title, items, key))}
            </>
          )}
        </>
      )}
    </>
  );
}

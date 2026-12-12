import { GitBranch, History } from "lucide-react";
import { useIsFetching } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { getSyncOverview } from "@/api/client";
import type { SyncOverview } from "@/api/contract";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { TabCount } from "@/components/resource-tabs";
import { SectionLayout, withIcons } from "@/components/section-layout";
import { StatusText } from "@/components/status-text";
import { useListQuery } from "@/hooks/use-list-query";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { loadGithubPeople } from "../client";
import { SyncHistory } from "../sync/details";
import { GithubPeopleSection } from "../sync/github-people";
import {
  isActive,
  needingAction,
  overallHealth,
  parseSyncTab,
  shownTone,
  syncQueryDefaults,
  type SyncQuery,
  type SyncTab,
} from "../sync/model";
import { SourceLine } from "../sync/sources";

const reread = () => queryClient.invalidateQueries({ queryKey: ["admin", "sync"] });
const crumbs = [
  { label: "管理主控台", href: "/admin" },
  { label: "同步中心", href: "/admin/sync" },
];
const tabs: { value: SyncTab; label: string; href: string }[] = [
  { value: "github", label: "GitHub", href: "/admin/sync" },
  { value: "log", label: "紀錄", href: "/admin/sync?tab=log" },
];

/** Cached observations and durable work only; provider calls run outside the identity API. */
export function SyncPage() {
  const [resource, reload] = useResource(getSyncOverview, ["admin", "sync"]);
  const [people] = useResource(loadGithubPeople, ["admin", "sync", "github-people"]);
  const [query, setQuery] = useListQuery(syncQueryDefaults);
  const tab = parseSyncTab(query.tab === "github" ? "" : `?tab=${query.tab}`);
  const refreshing = useIsFetching({ queryKey: ["admin", "sync"] }) > 0;
  const [now, setNow] = useState(() => Date.now());
  const active = resource.status === "ready" && resource.value.jobs.some(isActive);
  const wasActive = useRef(active);

  // "3 分鐘前" stays true while the page is open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  // Follow queued work until it finishes, then re-read the people it may have changed.
  useEffect(() => {
    if (wasActive.current && !active) void reread();
    wasActive.current = active;
    if (!active) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reread();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [active]);

  const overview = resource.status === "ready" ? resource.value : null;
  const pending = people.status === "ready" ? needingAction(people.value.people) : 0;
  // A tab's own filters do not follow it to another tab.
  // A tab's own filters do not follow it to another tab. The tab is the page shown: announced
  // as a navigation, so the section's sub-page rises (or slides in on phones).
  const switchTab = (next: SyncTab) =>
    setQuery({ ...syncQueryDefaults, tab: next }, { page: true });
  return (
    <>
      <SectionLayout
        label="同步來源"
        value={tab}
        onSelect={switchTab}
        pages={withIcons(
          tabs.map((item) => ({
            ...item,
            badge: item.value === "github" ? <TabCount value={pending} /> : undefined,
          })),
          { github: GitBranch, log: History },
          History,
        )}
        title="同步中心"
        crumbs={crumbs}
        root="github"
        phoneRoot="list+content"
        header={
          <PageHeader
            breadcrumbs={crumbs}
            title="同步中心"
            status={overview ? <Overall overview={overview} now={now} /> : undefined}
            description="GitHub 的同步狀態、成員與工作紀錄。"
            refreshing={refreshing && overview !== null}
            actions={<RefreshButton onClick={() => void reread()} refreshing={refreshing} />}
            className="lg:mb-6"
          />
        }
      >
        {" "}
        {!overview ? (
          <PageState
            status={resource.status === "error" ? "error" : "loading"}
            message={resource.status === "error" ? resource.message : undefined}
            onRetry={reload}
            skeleton={<ListSkeleton rows={3} />}
          />
        ) : tab === "log" ? (
          <SyncHistory jobs={overview.jobs} query={query} onQuery={setQuery} />
        ) : (
          <SourceTab overview={overview} now={now} query={query} onQuery={setQuery} />
        )}
      </SectionLayout>
    </>
  );
}

function Overall({ overview, now }: { overview: SyncOverview; now: number }) {
  const health = overallHealth(overview, now);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <StatusText label={health.label} tone={shownTone(health.tone)} className="font-normal" />
      {health.when && <span className="before:mr-1.5 before:content-['·']">{health.when}</span>}
    </span>
  );
}

function SourceTab({
  overview,
  now,
  query,
  onQuery,
}: {
  overview: SyncOverview;
  now: number;
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  const source = overview.sources.find((item) => item.provider === "github");
  if (!source)
    return <p className="py-10 text-center text-sm text-muted-foreground">沒有這個同步來源。</p>;
  return (
    <>
      <SourceLine source={source} overview={overview} now={now} onQueued={() => void reread()} />
      <div className="mt-6">
        <GithubPeopleSection query={query} onQuery={onQuery} />
      </div>
    </>
  );
}

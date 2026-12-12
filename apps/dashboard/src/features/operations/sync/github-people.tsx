import { InitialAvatar } from "@/components/initial-avatar";
import { ListToolbar } from "@/components/list-toolbar";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { VirtualList } from "@/components/virtual-list";
import { useResource } from "@/hooks/use-resource";
import { loadGithubPeople, type GithubPeople, type GithubPerson } from "../client";
import {
  describePerson,
  filterPeople,
  inGroup,
  peopleGroups,
  shownTone,
  type SyncQuery,
} from "./model";
import { StatusText } from "@/components/status-text";

/** Everyone Keyway knows in the GitHub organization, the ones needing attention first. */
export function GithubPeopleSection({
  query,
  onQuery,
}: {
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  const [resource, reload] = useResource(loadGithubPeople, ["admin", "sync", "github-people"]);
  if (resource.status !== "ready")
    return (
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton rows={3} />}
      />
    );
  return <People value={resource.value} query={query} onQuery={onQuery} />;
}

function People({
  value,
  query,
  onQuery,
}: {
  value: GithubPeople;
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  const options = peopleGroups
    .map((option) => ({
      ...option,
      count: value.people.filter((person) => inGroup(person, option.value)).length,
    }))
    .filter((option) => option.value === "all" || option.count > 0);
  const current = options.some((option) => option.value === query.group) ? query.group : "all";
  const rows = filterPeople(value.people, { q: query.q, group: current });
  if (value.people.length === 0)
    return (
      <p className="py-10 text-center text-sm text-pretty text-muted-foreground">
        {value.observedAt
          ? "還沒有人。成員綁定 GitHub 後會出現在這裡。"
          : "還沒有同步過，成員狀態會在第一次同步後出現。"}
      </p>
    );
  return (
    <>
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => onQuery({ q }),
          placeholder: "搜尋姓名、GitHub 帳號或 Email",
        }}
        filters={[
          {
            label: "成員狀態",
            value: current,
            onChange: (group) => onQuery({ group }),
            options: options.map((option) => ({
              value: option.value,
              label: `${option.label} ${option.count}`,
            })),
          },
        ]}
      />
      {rows.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">沒有符合的人。</p>
      )}
      <VirtualList
        items={rows}
        getKey={(person) => person.githubId}
        estimateSize={64}
        label="GitHub 成員"
        className="-mx-4 mt-2 sm:mx-0"
        renderItem={(person) => <PersonRow person={person} mode={value.mode} />}
      />
      <p className="mt-4 text-[12.5px] text-pretty text-muted-foreground">
        {value.mode === "membership"
          ? "本人綁定 GitHub 後由 Keyway 邀請；停用或解除綁定時只撤除 Keyway 加入的資格。"
          : "目前只讀取名單，Keyway 不會邀請或移除任何人。"}
      </p>
    </>
  );
}

function PersonRow({ person, mode }: { person: GithubPerson; mode: GithubPeople["mode"] }) {
  const state = describePerson(person, mode);
  const name = person.account?.displayName ?? person.login;
  return (
    <div className="relative flex items-start gap-3 px-4 py-3 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 sm:px-0 sm:before:inset-x-0 [li:first-child>&]:before:hidden">
      <InitialAvatar name={name} className="mt-0.5 size-8 text-xs" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] leading-snug font-medium">{name}</p>
        <p className="truncate text-[12.5px] leading-snug text-muted-foreground">
          <a
            href={person.profileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            @{person.login}
          </a>
          {person.account && <span> · {person.account.email}</span>}
        </p>
        {state.detail && (
          <p className="mt-0.5 text-[12.5px] leading-snug text-pretty text-muted-foreground sm:hidden">
            {state.detail}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right sm:w-64 sm:items-start sm:text-left">
        <StatusText label={state.label} tone={shownTone(state.tone)} />
        {state.detail && (
          <span className="hidden text-[12.5px] leading-snug text-pretty text-muted-foreground sm:block">
            {state.detail}
          </span>
        )}
      </div>
    </div>
  );
}

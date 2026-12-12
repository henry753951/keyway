import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useState } from "react";
import { getUser } from "@/api/client";
import { AutoLoadRow } from "@/ui/auto-load-row";
import { Button } from "@/ui/button";
import { DataTable, DataTableGroup, DataTableRow } from "@/ui/data-table";
import { ListToolbar } from "@/ui/list-toolbar";
import { formatDate, formatDay, formatTime } from "@/ui/lib/format";
import { cn } from "@/ui/lib/utils";
import { PageHeader } from "@/components/page-layout";
import { accountCrumbs } from "@/features/account/crumbs";
import { EmptyState, PageState } from "@/ui/page-layout";
import { ListSkeleton } from "@/ui/skeleton";
import { ActorPicker } from "@/features/operations/audit/actor-picker";
import { useCursorList, type CursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import {
  getNotificationLog,
  type Channel,
  type LogChannel,
  type LogEntry,
  type LogQuery,
  type NotificationLog,
} from "./client";

/**
 * 通知紀錄: what was sent, to whom, on which channel, and how each channel ended, newest first,
 * grouped by day. `all` is 管理主控台's (everyone, filtered by person, topic and channel); `mine`
 * is 個人資料 › 通知設定 › 紀錄. Both keep 30 days, as the notifications do.
 */

type Scope = "mine" | "all";
type Filters = { person: string; topic: string; channel: string };
const defaults: Filters = { person: "", topic: "", channel: "" };

const channelLabel: Record<Channel, string> = { inbox: "站內", push: "推播" };
const channels: Channel[] = ["inbox", "push"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Why a channel did not deliver, in a few words (the API's stable codes). */
const reasons: Record<string, string> = {
  turned_off: "已關閉",
  archived: "已封存",
  not_admin: "不再是管理員",
  no_device: "沒有裝置",
  inactive: "帳號停用",
  stale: "超過一天",
  gave_up: "多次失敗",
  unknown_topic: "已停用的通知",
  not_configured: "伺服器未設定",
  push_gone: "裝置已失效",
  push_rejected: "推播被拒",
  push_retry: "推播重試中",
};
export const reasonText = (code: string | null) => (code ? (reasons[code] ?? "其他原因") : "");

const resultText: Record<LogChannel["result"], string> = {
  delivered: "已送出",
  failed: "失敗",
  skipped: "略過",
  pending: "等待中",
};

function logList(scope: Scope, query: LogQuery): CursorList<NotificationLog, LogEntry> {
  return {
    queryKey: ["notifications", "log", scope, query],
    fetchPage: (cursor, signal) => getNotificationLog(scope, { ...query, before: cursor }, signal),
    nextCursor: (page) => page.nextCursor,
    items: (page) => page.items,
  };
}

/** One channel's result: the word, and the reason under it when it did not deliver. */
function ChannelCell({ value }: { value: LogChannel | undefined }) {
  if (!value) return null;
  return (
    <span className="grid">
      <span
        className={cn(
          value.result === "failed" && "text-destructive",
          value.result === "skipped" && "text-muted-foreground",
        )}
      >
        {resultText[value.result]}
      </span>
      {value.reason && value.result !== "delivered" && (
        <span className="text-[12px] text-muted-foreground">{reasonText(value.reason)}</span>
      )}
    </span>
  );
}

/** 「站內 · 推播（沒有裝置）」: what each channel did, for a phone's one line. */
export function channelSummary(entry: LogEntry): string {
  return channels
    .flatMap((channel) => {
      const value = entry.channels.find((item) => item.channel === channel);
      if (!value) return [];
      if (value.result === "delivered") return [channelLabel[channel]];
      const why = reasonText(value.reason);
      const label = channelLabel[channel];
      return [`${label}${resultText[value.result]}${why ? `（${why}）` : ""}`];
    })
    .join(" · ");
}

/** The person behind an id in the filter; the id's start until the name arrives. */
function usePersonName(id: string): string {
  const person = useQuery({
    queryKey: ["admin", "user", id],
    queryFn: ({ signal }) => getUser(id, signal),
    enabled: UUID.test(id),
    staleTime: 60_000,
  });
  return person.data?.displayName ?? `帳號 ${id.slice(0, 8)}`;
}

export function NotificationLogPage({ scope }: { scope: Scope }) {
  const [raw, setQuery] = useListQuery(defaults);
  const filters: Filters = {
    person: scope === "all" && UUID.test(raw.person) ? raw.person : "",
    topic: /^[a-z]+(\.[a-z_]+)+$/.test(raw.topic) ? raw.topic : "",
    channel: channels.includes(raw.channel as Channel) ? raw.channel : "",
  };
  const query: LogQuery = {
    recipient: filters.person || undefined,
    topic: filters.topic || undefined,
    channel: (filters.channel || undefined) as Channel | undefined,
  };
  const list = useCursorList(logList(scope, query), { retainPrevious: true });
  const topics = list.pages?.[0]?.topics ?? [];
  const [picking, setPicking] = useState(false);
  const personName = usePersonName(filters.person);
  const narrowed = Boolean(filters.person || filters.topic || filters.channel);
  const all = scope === "all";
  const columns = [
    { key: "time", label: "時間", width: "4.5rem", muted: true },
    ...(all ? [{ key: "who", label: "收件人", width: "minmax(6rem,0.8fr)", wrap: true }] : []),
    { key: "what", label: "通知", width: "minmax(9rem,1.6fr)", wrap: true },
    ...channels.map((channel) => ({ key: channel, label: channelLabel[channel], width: "6rem" })),
  ];
  // Newest first, one group per day.
  const days: { day: string; items: LogEntry[] }[] = [];
  for (const entry of list.items) {
    const day = formatDay(entry.createdAt);
    const last = days.at(-1);
    if (last?.day === day) last.items.push(entry);
    else days.push({ day, items: [entry] });
  }
  return (
    <>
      <PageHeader
        title="通知紀錄"
        breadcrumbs={
          all
            ? [
                { label: "管理主控台", href: "/admin" },
                { label: "通知紀錄", href: "/admin/notifications" },
              ]
            : accountCrumbs(
                { label: "通知設定", href: "/account/notifications" },
                { label: "通知紀錄", href: "/account/notifications/history" },
              )
        }
        description="顯示近 30 天的站內通知和推播結果。"
        refreshing={list.status === "ready" && list.refreshing}
      />
      <ListToolbar
        filters={[
          ...(all
            ? [
                {
                  label: "收件人",
                  value: filters.person,
                  onChange: (person: string) => setQuery({ person }),
                  more: { label: "選擇成員…", onSelect: () => setPicking(true) },
                  options: [
                    { value: "", label: "所有人" },
                    ...(filters.person ? [{ value: filters.person, label: personName }] : []),
                  ],
                },
              ]
            : []),
          {
            label: "主題",
            value: filters.topic,
            onChange: (topic) => setQuery({ topic }),
            options: [
              { value: "", label: "所有主題" },
              ...topics.map((topic) => ({ value: topic.key, label: topic.label })),
              // A shared link's topic before the list (and its labels) has loaded.
              ...(filters.topic && !topics.some((topic) => topic.key === filters.topic)
                ? [{ value: filters.topic, label: filters.topic }]
                : []),
            ],
          },
          {
            label: "管道",
            value: filters.channel,
            onChange: (channel) => setQuery({ channel }),
            options: [
              { value: "", label: "所有管道" },
              ...channels.map((channel) => ({ value: channel, label: channelLabel[channel] })),
            ],
          },
        ]}
      />
      <PageState
        status={list.status}
        message={list.message}
        onRetry={list.reload}
        skeleton={<ListSkeleton variant="two-line" rows={8} />}
      >
        {list.status === "ready" &&
          (list.items.length === 0 ? (
            <EmptyState
              icon={<History />}
              title={narrowed ? "沒有符合的紀錄" : "沒有通知紀錄"}
              info={narrowed ? undefined : "顯示近 30 天的通知。"}
              action={
                narrowed && (
                  <Button
                    variant="ghost"
                    className="rounded-full"
                    onClick={() => setQuery(defaults)}
                  >
                    清除篩選
                  </Button>
                )
              }
            />
          ) : (
            <>
              <DataTable label="通知紀錄" columns={columns} busy={list.refreshing}>
                {days.map(({ day, items }) => (
                  <DataTableGroup key={day} label={day}>
                    {items.map((entry) => {
                      const time = (
                        <time dateTime={entry.createdAt} title={formatDate(entry.createdAt)}>
                          {formatTime(entry.createdAt)}
                        </time>
                      );
                      const who = entry.recipient.displayName;
                      return (
                        <DataTableRow
                          key={entry.id}
                          align="start"
                          cells={{
                            time,
                            who: (
                              <button
                                type="button"
                                onClick={() => setQuery({ person: entry.recipient.id })}
                                title="只看這個人的紀錄"
                                className="text-left hover:underline focus-inset"
                              >
                                {who}
                              </button>
                            ),
                            what: (
                              <span className="grid">
                                <span>{entry.title}</span>
                                <span className="text-[12px] text-muted-foreground">
                                  {entry.topicLabel}
                                </span>
                              </span>
                            ),
                            ...Object.fromEntries(
                              channels.map((channel) => [
                                channel,
                                <ChannelCell
                                  key={channel}
                                  value={entry.channels.find((item) => item.channel === channel)}
                                />,
                              ]),
                            ),
                          }}
                          compact={{
                            title: entry.title,
                            subtitle: all
                              ? `${who} · ${channelSummary(entry)}`
                              : channelSummary(entry),
                            trailing: time,
                          }}
                        />
                      );
                    })}
                  </DataTableGroup>
                ))}
              </DataTable>
              <AutoLoadRow
                className="mt-3"
                hasMore={list.hasMore}
                status={list.more}
                count={list.items.length}
                onLoad={list.loadMore}
                onRetry={list.retryMore}
                errorText="無法載入較早的紀錄，請再試一次。"
              />
            </>
          ))}
      </PageState>
      {all && (
        <ActorPicker
          open={picking}
          onOpenChange={setPicking}
          title="選擇收件人"
          description="只顯示寄給這個人的通知。"
          onPick={(person) => {
            setPicking(false);
            setQuery({ person });
          }}
        />
      )}
    </>
  );
}

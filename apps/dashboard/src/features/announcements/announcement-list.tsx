import { Pin } from "lucide-react";
import { createElement } from "react";
import { InsetGroup, Row } from "@/components/inset-group";
import { cn } from "@/lib/utils";
import type { AnnouncementSummary } from "./client";
import {
  authorName,
  categoryIcon,
  categoryLabel,
  groupAnnouncements,
  postedWhen,
  windowState,
} from "./meta";

/** One announcement: the category's tile (a dot while unread), title, who · preview, when. */
function AnnouncementRow({
  item,
  now,
  selected,
  wide,
  onOpen,
}: {
  item: AnnouncementSummary;
  now: number;
  selected: boolean;
  wide: boolean;
  onOpen: (item: AnnouncementSummary) => void;
}) {
  const unread = !item.read;
  const maintenance = item.maintenance ? windowState(item.maintenance, now) : null;
  return (
    <Row
      href={`/announcements/a/${item.id}`}
      onNavigate={() => onOpen(item)}
      selected={selected}
      chevron={!wide}
      leading={
        <span className="relative block">
          <span
            className={cn(
              "grid size-8 place-items-center rounded-[9px]",
              unread ? "bg-accent text-link" : "bg-muted text-foreground/75",
            )}
          >
            {createElement(categoryIcon(item.category), {
              className: "size-[18px]",
              "aria-hidden": true,
            })}
          </span>
          {unread && (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-primary ring-2 ring-card"
            />
          )}
        </span>
      }
      label={
        <span className={unread ? "font-semibold" : undefined}>
          {unread && <span className="sr-only">未讀：</span>}
          {item.title}
        </span>
      }
      detail={
        <>
          {maintenance === "now" ? (
            <span className="font-medium text-warning">維護中 · </span>
          ) : maintenance === "upcoming" ? (
            <span className="font-medium text-warning">即將維護 · </span>
          ) : null}
          {authorName(item)} · {categoryLabel(item.category)}
          {item.excerpt && ` — ${item.excerpt}`}
        </>
      }
      value={
        <time dateTime={item.createdAt} className="text-[13px] tabular-nums">
          {postedWhen(item.createdAt, now)}
        </time>
      }
    />
  );
}

/**
 * 置頂 first, then the rest newest first (the API's order), each its own group. `wide`: beside
 * the reader, so rows have no chevron and the open one is highlighted.
 */
export function AnnouncementList({
  items,
  now,
  selectedId,
  wide = false,
  onOpen,
}: {
  items: AnnouncementSummary[];
  now: number;
  selectedId?: string | undefined;
  wide?: boolean;
  onOpen: (item: AnnouncementSummary) => void;
}) {
  const { pinned, rest } = groupAnnouncements(items);
  const rows = (list: AnnouncementSummary[]) =>
    list.map((item) => (
      <AnnouncementRow
        key={item.id}
        item={item}
        now={now}
        selected={item.id === selectedId}
        wide={wide}
        onOpen={onOpen}
      />
    ));
  return (
    <>
      {pinned.length > 0 && (
        <InsetGroup
          caption={
            <span className="inline-flex items-center gap-1.5">
              <Pin className="size-3.5" aria-hidden />
              置頂
            </span>
          }
          label="置頂"
        >
          {rows(pinned)}
        </InsetGroup>
      )}
      {rest.length > 0 &&
        (pinned.length ? (
          <InsetGroup caption="最新">{rows(rest)}</InsetGroup>
        ) : (
          <InsetGroup label="公告">{rows(rest)}</InsetGroup>
        ))}
    </>
  );
}

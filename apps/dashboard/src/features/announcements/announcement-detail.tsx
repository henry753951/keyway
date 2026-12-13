import { Ellipsis, Mail, Pencil, Pin, Send, Timer, Trash2, UsersRound, Wrench } from "lucide-react";
import { createElement, useState } from "react";
import { toast } from "sonner";
import type { Crumb } from "@/components/breadcrumbs";
import { DeletionReview } from "@/components/deletion-review";
import { Section, ValueRow } from "@/ui/list";
import { paneBar } from "@/ui/split-panes";
import { PageHeader } from "@/components/page-layout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import {
  deleteAnnouncement,
  getDeletion,
  type Announcement,
  type AnnouncementDeletion,
} from "./client";
import { AnnouncementBody } from "./markdown";
import {
  announcementError,
  audienceText,
  authorName,
  categoryIcon,
  categoryLabel,
  postedWhen,
  windowState,
  windowText,
} from "./meta";

/** The maintenance window under the title: when, and whether it is on now. */
function MaintenanceStrip({
  window,
  now,
}: {
  window: { start: string; end: string };
  now: number;
}) {
  const state = windowState(window, now);
  return (
    <div
      className={cn(
        "mt-4 flex items-center gap-3 rounded-2xl px-4 py-3",
        state === "over" ? "bg-muted text-muted-foreground" : "bg-warning-soft",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl",
          state === "over" ? "bg-background/60" : "bg-background/60 text-warning",
        )}
      >
        <Wrench className="size-[18px]" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-muted-foreground">
          {state === "now" ? "維護中" : state === "upcoming" ? "維護時間" : "維護已結束"}
        </span>
        <span className="block text-[16px] font-semibold tabular-nums">{windowText(window)}</span>
      </span>
    </div>
  );
}

/**
 * One announcement: the title, who posted it and when, the maintenance window up front, the body
 * as reading text, then who it is for and how it was sent. 編輯 for the author, 刪除 for the
 * author and administrators, both in the ⋯ menu; deleting shows what goes with it first.
 */
export function AnnouncementDetail({
  item,
  crumbs,
  pane = false,
  now,
  onEdit,
  onDeleted,
}: {
  item: Announcement;
  crumbs: Crumb[];
  /** Beside the list (from 1024 px): the page header is the list's; only the menu stays. */
  pane?: boolean;
  now: number;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [impact, setImpact] = useState<AnnouncementDeletion | null>(null);
  const [asking, setAsking] = useState(false);

  async function askDelete() {
    try {
      setImpact(await getDeletion(item.id));
      setAsking(true);
    } catch (failure) {
      toast.error(announcementError(failure, "暫時無法刪除，請稍後再試。"));
    }
  }

  const menu =
    item.can.edit || item.can.delete ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="這則公告的選項"
          className="grid size-10 place-items-center rounded-full text-link hover:bg-muted data-[state=open]:bg-muted"
        >
          <Ellipsis className="size-5" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {item.can.edit && (
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil aria-hidden />
              編輯
            </DropdownMenuItem>
          )}
          {item.can.delete && (
            <DropdownMenuItem variant="destructive" onSelect={() => void askDelete()}>
              <Trash2 aria-hidden />
              刪除
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : undefined;

  const email = item.delivery.email;
  const emailStatus = email
    ? [
        `已寄出 ${email.sent} 封`,
        email.pending && `待寄 ${email.pending}`,
        email.failed && `失敗 ${email.failed}`,
        email.skipped && `略過 ${email.skipped}`,
        email.unknown && `結果未明 ${email.unknown}`,
      ]
        .filter(Boolean)
        .join("、")
    : undefined;
  const removed = impact
    ? [
        "這則公告",
        ...(impact.notifications ? [`${impact.notifications} 人收件匣裡的通知`] : []),
        ...(impact.pendingDeliveries ? [`${impact.pendingDeliveries} 則還沒送出的推播`] : []),
      ]
    : [];
  const kept = [
    ...(item.delivery.push && impact && impact.notifications > impact.pendingDeliveries
      ? ["已送出的推播仍在對方裝置上"]
      : []),
    ...(item.delivery.forceEmail ? ["已寄出的 Email 無法收回"] : []),
    "稽核紀錄",
  ];

  return (
    <>
      {pane ? (
        <div data-scroll-inset="" className={cn(paneBar, "sticky top-0 z-10 justify-end bg-card")}>
          {menu}
        </div>
      ) : (
        <PageHeader breadcrumbs={crumbs} navTitle="公告" title="公告" actions={menu} />
      )}
      {/* One explicit measure in the flex-column reader. Auto margins would otherwise
          size the post and its metadata independently to their contents. */}
      <div className={pane ? "mx-auto w-full min-w-0 max-w-3xl px-8 py-6" : "min-w-0"}>
        <article aria-labelledby={`announcement-${item.id}`}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 text-link">
              {createElement(categoryIcon(item.category), {
                className: "size-3.5",
                "aria-hidden": true,
              })}
              {categoryLabel(item.category)}
            </span>
            {item.pinned && (
              <span className="inline-flex items-center gap-1">
                <Pin className="size-3.5" aria-hidden />
                置頂
              </span>
            )}
            {item.expired && <span className="rounded-full bg-muted px-2 py-0.5">已下架</span>}
          </p>
          <h2
            id={`announcement-${item.id}`}
            className="mt-1.5 text-[24px] leading-tight font-bold tracking-tight [overflow-wrap:anywhere] sm:text-[28px]"
          >
            {item.title}
          </h2>
          <p className="mt-2 text-[14px] text-muted-foreground">
            {authorName(item)} ·{" "}
            <time dateTime={item.createdAt} title={formatDate(item.createdAt)}>
              {postedWhen(item.createdAt, now)}
            </time>
            {item.editedAt && " · 已編輯"}
          </p>
          {item.maintenance && <MaintenanceStrip window={item.maintenance} now={now} />}
          <AnnouncementBody body={item.body} className="mt-5" />
        </article>
        <div className="mt-8">
          <Section caption="對象">
            <ValueRow
              icon={UsersRound}
              label="給"
              detail={audienceText(item.audience)}
              detailLines={2}
            />
            {item.expiresAt && (
              <ValueRow
                icon={Timer}
                label={item.expired ? "已下架" : "下架時間"}
                value={formatDate(item.expiresAt)}
              />
            )}
          </Section>
          {(item.mine || item.can.delete) && (
            <Section caption="發送" footer="發佈後無法更改對象或發送方式。">
              <ValueRow
                icon={UsersRound}
                label="站內通知"
                value={`${item.delivery.recipients} 人`}
              />
              {item.delivery.forceEmail && (
                <ValueRow
                  icon={Mail}
                  label="強制 Email 通知"
                  detail={emailStatus ?? "已啟用"}
                  detailLines={2}
                  info={emailStatus}
                />
              )}
              <ValueRow
                icon={Send}
                label="推播"
                value={item.delivery.push ? "依個人設定" : "未傳送"}
              />
            </Section>
          )}
        </div>
      </div>
      <DeletionReview
        open={asking}
        onOpenChange={setAsking}
        title={`刪除「${item.title}」？`}
        removed={removed}
        kept={kept}
        hold={Boolean(impact && impact.recipients > 10)}
        summary={impact ? `公告與 ${impact.notifications} 則通知會一起刪除。` : undefined}
        confirmLabel="刪除公告"
        onDelete={async () => {
          try {
            await deleteAnnouncement(item.id);
            toast.success("已刪除公告");
            onDeleted();
            return true;
          } catch (failure) {
            toast.error(announcementError(failure, "暫時無法刪除，請稍後再試。"));
            return false;
          }
        }}
      />
    </>
  );
}

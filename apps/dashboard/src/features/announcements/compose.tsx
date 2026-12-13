import { useQuery } from "@tanstack/react-query";
import {
  AlignLeft,
  Mail,
  Tags,
  Type,
  Inbox,
  Pin,
  Send,
  Timer,
  UsersRound,
  Wrench,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { createElement, useState, type FormEvent } from "react";
import type { Crumb } from "@/components/breadcrumbs";
import { InsetSelect } from "@/components/choice-rows";
import { FieldRow, Section, ValueRow, ToggleRow, insetControl } from "@/ui/list";
import { PageHeader } from "@/components/page-layout";
import { tourAnchors } from "@/features/tours/catalog";
import { SaveBar } from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { AudiencePicker } from "./audience-picker";
import {
  announcementKeys,
  getReach,
  type Announcement,
  type AnnouncementOptions,
  type AnnouncementPatch,
  type Category,
  type NewAnnouncement,
} from "./client";
import {
  BODY_MAX,
  TITLE_MAX,
  announcementPatch,
  blankDraft,
  draftFields,
  draftOf,
  draftProblem,
  hoursFromNow,
  newAnnouncement,
  type Draft,
} from "./draft";
import { AnnouncementBody } from "./markdown";
import {
  announcementError,
  audienceText,
  categories,
  categoryIcon,
  categoryLabel,
  windowText,
} from "./meta";

/**
 * 新增公告 (fill in → 預覽 → 發佈) and 編輯 (the text, category, times and pin; the audience and
 * push are fixed once posted). The 推播 row says how many turned 公告 push off.
 */
export function ComposeView({
  options,
  editing,
  crumbs,
  onPost,
  onSave,
}: {
  options: AnnouncementOptions;
  /** The announcement being edited; none when posting a new one. */
  editing?: Announcement | undefined;
  crumbs: Crumb[];
  onPost: (input: NewAnnouncement) => Promise<void>;
  onSave: (patch: AnnouncementPatch) => Promise<void>;
}) {
  const reduced = useReducedMotion();
  const [draft, setDraft] = useState<Draft>(() =>
    editing
      ? draftOf(editing)
      : { ...blankDraft, audience: { ...blankDraft.audience, all: options.poster.canAddressAll } },
  );
  const [step, setStep] = useState<"form" | "review">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const { poster } = options;
  const reach = useQuery({
    queryKey: announcementKeys.reach(draft.audience),
    queryFn: ({ signal }) => getReach(draft.audience, signal),
    enabled: !editing,
    staleTime: 30_000,
  });
  const people = reach.data?.recipients;
  const mailReady = poster.emailConfigured === true;
  const mailCount = reach.data?.emailRecipients;
  const mailSummary = mailCount === undefined ? "人數待確認" : `預計 ${mailCount} 封`;
  const emailScope = "寄送公告全文給所有指定對象，包含待啟用成員。";
  const emailHelp = emailScope + "即使尚未驗證信箱或已關閉推播，也會寄送。";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing && draft.forceEmail && !mailReady) {
      set({ forceEmail: false });
      setError("寄信服務尚未設定，已關閉強制 Email 通知。");
      setStep("form");
      return;
    }
    const problem = draftProblem(draft, Boolean(editing));
    if (problem) {
      setError(problem);
      return;
    }
    if (!editing && step === "form") {
      setStep("review");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (editing) await onSave(announcementPatch(draft, poster.canPin));
      else await onPost(newAnnouncement(draft, poster.canPin));
    } catch (failure) {
      setError(announcementError(failure, editing ? "暫時無法儲存。" : "暫時無法發佈。"));
    } finally {
      setBusy(false);
    }
  }

  const preview = draftFields(draft);
  const title = editing ? "編輯公告" : step === "review" ? "預覽" : "新增公告";

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <PageHeader
        breadcrumbs={crumbs}
        title={title}
        info={
          step === "review"
            ? "站內通知只發給已啟用的成員，推播依個人設定。"
            : editing
              ? "修改不會再通知一次。"
              : poster.hourlyLimit === null
                ? `每天最多 ${poster.dailyLimit} 則。`
                : `每人一小時最多 ${poster.hourlyLimit} 則、一天最多 ${poster.dailyLimit} 則。`
        }
      />
      <m.div
        key={step}
        initial={reduced ? false : { opacity: 0, x: step === "review" ? 24 : -24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {step === "review" ? (
          <>
            <article className="mb-7 group-surface bg-card px-4 py-5 sm:px-6">
              <p className="inline-flex items-center gap-1.5 text-[13px] font-medium text-link">
                {createElement(categoryIcon(preview.category), {
                  className: "size-3.5",
                  "aria-hidden": true,
                })}
                {categoryLabel(preview.category)}
              </p>
              <h2 className="mt-1.5 text-[22px] leading-tight font-bold tracking-tight [overflow-wrap:anywhere]">
                {preview.title}
              </h2>
              {preview.maintenance && (
                <p className="mt-3 inline-flex items-center gap-2 rounded-xl bg-warning-soft px-3 py-2 text-[14px] font-medium">
                  <Wrench className="size-4 text-warning" aria-hidden />
                  {windowText(preview.maintenance)}
                </p>
              )}
              <AnnouncementBody body={preview.body} className="mt-4" />
            </article>
            <Section caption="對象">
              <ValueRow
                icon={UsersRound}
                label="給"
                detailLines={2}
                detail={audienceText({
                  all: draft.audience.all,
                  roles: options.roles.filter((role) => draft.audience.roleIds.includes(role.id)),
                  people: options.people.filter((person) =>
                    draft.audience.userIds.includes(person.id),
                  ),
                })}
              />
            </Section>
            <Section caption="發送" footer={draft.forceEmail ? emailScope : undefined}>
              <ValueRow
                icon={Inbox}
                label="站內通知"
                value={people !== undefined ? `${people} 人` : "人數待確認"}
                info="只通知已啟用的成員，不包含發佈者。"
              />
              <ValueRow icon={Send} label="推播" value={draft.push ? "依個人設定" : "不傳送"} />
              <ValueRow
                icon={Mail}
                label="強制 Email 通知"
                value={draft.forceEmail ? mailSummary : "不寄送"}
                info={emailHelp}
              />
              {preview.expiresAt && (
                <ValueRow
                  icon={Timer}
                  label="下架時間"
                  value={new Date(preview.expiresAt).toLocaleString("zh-TW")}
                />
              )}
              {draft.pinned && poster.canPin && <ValueRow icon={Pin} label="置頂" value="是" />}
            </Section>
          </>
        ) : (
          <>
            <Section
              caption="內容"
              info="內文支援 **粗體**、*斜體*、`代碼`、以「- 」開頭的清單，以及 [文字](https://…) 連結；網址也會自動變成連結。"
            >
              <FieldRow icon={Type} id="announcement-title" label="標題">
                <Input
                  id="announcement-title"
                  value={draft.title}
                  onChange={(event) => set({ title: event.target.value })}
                  maxLength={TITLE_MAX}
                  placeholder="例如：NAS 週六晚上維護"
                  className={insetControl}
                  required
                />
              </FieldRow>
              <FieldRow icon={Tags} id="announcement-category" label="類別">
                <InsetSelect
                  id="announcement-category"
                  value={draft.category}
                  onChange={(event) => set({ category: event.target.value as Category | "" })}
                  className="text-link"
                >
                  <option value="">不分類</option>
                  {categories.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </InsetSelect>
              </FieldRow>
              <FieldRow icon={AlignLeft} id="announcement-body" label="內文" stacked>
                <textarea
                  id="announcement-body"
                  value={draft.body}
                  onChange={(event) => set({ body: event.target.value })}
                  maxLength={BODY_MAX}
                  rows={8}
                  placeholder="要讓大家知道什麼？"
                  className="field-sizing-content min-h-40 w-full resize-none border-0 bg-transparent pb-3 text-[15.5px] leading-7 outline-none placeholder:text-muted-foreground/70"
                  required
                />
              </FieldRow>
            </Section>

            {!editing && (
              <AudiencePicker
                options={options}
                value={draft.audience}
                onChange={(audience) => set({ audience })}
              />
            )}

            {!editing && (
              <Section
                caption="發送"
                info="關掉公告推播的人不會收到推播。"
                footer={mailReady && draft.forceEmail ? emailScope : "發佈後無法更改發送方式。"}
              >
                <ToggleRow
                  icon={Send}
                  label="推播"
                  detail={
                    draft.push && reach.data?.pushOff
                      ? `${reach.data.pushOff} 人關閉了公告推播`
                      : undefined
                  }
                  checked={draft.push}
                  onChange={(push) => set({ push })}
                />
                <ToggleRow
                  icon={Mail}
                  label="強制 Email 通知"
                  checked={mailReady && draft.forceEmail}
                  disabled={!mailReady}
                  disabledReason="請先設定寄信服務與寄件地址。"
                  info={mailReady ? emailHelp : undefined}
                  detail={
                    !mailReady
                      ? "尚未設定寄信服務"
                      : draft.forceEmail
                        ? mailSummary
                        : "寄送公告全文"
                  }
                  onChange={(forceEmail) => set({ forceEmail })}
                />
              </Section>
            )}

            <Section
              caption="選項"
              info="維護時間顯示在公告最上面；自動下架後從列表移除，連結仍可開啟。"
            >
              <ToggleRow
                icon={Wrench}
                label="維護時間"
                checked={draft.maintenanceOn}
                onChange={(maintenanceOn) =>
                  set({
                    maintenanceOn,
                    ...(maintenanceOn && !draft.start
                      ? {
                          start: hoursFromNow(24),
                          end: hoursFromNow(26),
                          category: draft.category || "MAINTENANCE",
                        }
                      : {}),
                  })
                }
              />
              {draft.maintenanceOn && (
                <>
                  <FieldRow id="announcement-start" label="開始">
                    <input
                      id="announcement-start"
                      type="datetime-local"
                      value={draft.start}
                      onChange={(event) => set({ start: event.target.value })}
                      className={cn(insetControl, "text-link")}
                    />
                  </FieldRow>
                  <FieldRow id="announcement-end" label="結束">
                    <input
                      id="announcement-end"
                      type="datetime-local"
                      value={draft.end}
                      min={draft.start || undefined}
                      onChange={(event) => set({ end: event.target.value })}
                      className={cn(insetControl, "text-link")}
                    />
                  </FieldRow>
                </>
              )}
              <ToggleRow
                icon={Timer}
                label="自動下架"
                checked={draft.expiryOn}
                onChange={(expiryOn) =>
                  set({
                    expiryOn,
                    ...(expiryOn && !draft.expiresAt
                      ? {
                          expiresAt:
                            draft.maintenanceOn && draft.end ? draft.end : hoursFromNow(24 * 7),
                        }
                      : {}),
                  })
                }
              />
              {draft.expiryOn && (
                <FieldRow id="announcement-expiry" label="下架時間">
                  <input
                    id="announcement-expiry"
                    type="datetime-local"
                    value={draft.expiresAt}
                    onChange={(event) => set({ expiresAt: event.target.value })}
                    className={cn(insetControl, "text-link")}
                  />
                </FieldRow>
              )}
              {poster.canPin && (
                <ToggleRow
                  icon={Pin}
                  label="置頂"
                  checked={draft.pinned}
                  onChange={(pinned) => set({ pinned })}
                />
              )}
            </Section>
          </>
        )}
      </m.div>
      <SaveBar
        tour={editing ? undefined : tourAnchors.announceSubmit}
        label={editing ? "儲存" : step === "form" ? "預覽" : "發佈"}
        busy={busy}
        error={error}
        {...(step === "review"
          ? { secondary: { label: "上一步", onClick: () => setStep("form") } }
          : {})}
      />
    </form>
  );
}

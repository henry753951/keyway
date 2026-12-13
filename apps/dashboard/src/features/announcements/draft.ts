import type {
  Announcement,
  AnnouncementPatch,
  Audience,
  Category,
  NewAnnouncement,
} from "./client";

/** The composer's state; times are `datetime-local` values (local time, minutes). */
export type Draft = {
  title: string;
  body: string;
  category: Category | "";
  pinned: boolean;
  maintenanceOn: boolean;
  start: string;
  end: string;
  expiryOn: boolean;
  expiresAt: string;
  audience: Audience;
  push: boolean;
  forceEmail: boolean;
};

/** The API's bounds (CreateAnnouncement). */
export const TITLE_MAX = 120;
export const BODY_MAX = 20_000;

export const blankDraft: Draft = {
  title: "",
  body: "",
  category: "",
  pinned: false,
  maintenanceOn: false,
  start: "",
  end: "",
  expiryOn: false,
  expiresAt: "",
  audience: { all: true, roleIds: [], userIds: [] },
  push: true,
  forceEmail: false,
};

const HOUR = 3_600_000;

/** A `datetime-local` value for a Date. */
export function localInput(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}
const fromLocal = (value: string) => (value ? new Date(value).toISOString() : null);

/** The top of an hour some hours from now, as a `datetime-local` value. */
export function hoursFromNow(hours: number, now = Date.now()): string {
  const date = new Date(now + hours * HOUR);
  date.setMinutes(0, 0, 0);
  return localInput(date);
}

/** An announcement's editable fields as a draft (the audience and push are fixed). */
export function draftOf(item: Announcement): Draft {
  return {
    ...blankDraft,
    title: item.title,
    body: item.body,
    category: item.category ?? "",
    pinned: item.pinned,
    maintenanceOn: Boolean(item.maintenance),
    start: item.maintenance ? localInput(new Date(item.maintenance.start)) : "",
    end: item.maintenance ? localInput(new Date(item.maintenance.end)) : "",
    expiryOn: Boolean(item.expiresAt),
    expiresAt: item.expiresAt ? localInput(new Date(item.expiresAt)) : "",
  };
}

/** Why the draft cannot go on yet, in a line; null when it can. */
export function draftProblem(draft: Draft, editing: boolean, now = Date.now()): string | null {
  if (!draft.title.trim()) return "請輸入標題。";
  if (draft.title.trim().length > TITLE_MAX) return `標題最多 ${TITLE_MAX} 字。`;
  if (!draft.body.trim()) return "請輸入內容。";
  if (draft.body.trim().length > BODY_MAX) return "內容太長，請縮短後再發佈。";
  if (draft.maintenanceOn && (!draft.start || !draft.end)) return "請選擇維護的開始與結束時間。";
  if (draft.maintenanceOn && Date.parse(draft.end) <= Date.parse(draft.start))
    return "維護結束要晚於開始。";
  if (draft.expiryOn && (!draft.expiresAt || Date.parse(draft.expiresAt) <= now))
    return "下架時間要在現在之後。";
  if (
    !editing &&
    !draft.audience.all &&
    !draft.audience.roleIds.length &&
    !draft.audience.userIds.length
  )
    return "請選擇要給誰看。";
  return null;
}

/** The text, category and times as the API takes them. */
export function draftFields(draft: Draft) {
  return {
    title: draft.title.trim(),
    body: draft.body.trim(),
    category: draft.category || null,
    maintenance:
      draft.maintenanceOn && draft.start && draft.end
        ? { start: fromLocal(draft.start)!, end: fromLocal(draft.end)! }
        : null,
    expiresAt: draft.expiryOn ? fromLocal(draft.expiresAt) : null,
  };
}

/** A new post: everyone means no named roles or people; only administrators pin. */
export function newAnnouncement(draft: Draft, canPin: boolean): NewAnnouncement {
  return {
    ...draftFields(draft),
    pinned: canPin && draft.pinned,
    audience: draft.audience.all ? { all: true, roleIds: [], userIds: [] } : draft.audience,
    push: draft.push,
    forceEmail: draft.forceEmail,
  };
}

/** An edit: the text and times, and the pin only for those who may pin. */
export function announcementPatch(draft: Draft, canPin: boolean): AnnouncementPatch {
  return { ...draftFields(draft), ...(canPin ? { pinned: draft.pinned } : {}) };
}

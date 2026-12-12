import { z } from "zod";
import { announcementCategories, categoryLabel } from "../../announcements/categories.ts";
import { defineTopic, type RenderContext } from "../topics.ts";
import { shortText } from "./format.ts";

/** 公告 topics. Every export is a topic; the catalog collects them all. */

function formatTime(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("zh-TW", {
      timeZone,
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** 「維護時間：12/8（一）22:00 – 12/9（二）02:00」 in the reader's time zone. */
const maintenanceLine = (window: { start: string; end: string }, context: RenderContext) =>
  `維護時間：${formatTime(window.start, context.timeZone)} – ${formatTime(window.end, context.timeZone)}`;

/**
 * A new announcement for its audience. The inbox always carries it; push follows each
 * recipient's 公告 switch, unless the poster turned push off for this one.
 */
export const announcementPosted = defineTopic({
  key: "announcement.posted",
  category: "announcements",
  data: z.object({
    title: z.string().transform((value) => value.slice(0, 120)),
    /** One paragraph for the inbox and push. */
    excerpt: shortText,
    category: z.enum(announcementCategories).nullable(),
    maintenance: z.object({ start: z.iso.datetime(), end: z.iso.datetime() }).nullable(),
    push: z.boolean(),
  }),
  url: (subject) => `/announcements/a/${subject.id}`,
  render: (data, context) => ({
    title: data.category ? `${categoryLabel[data.category]}：${data.title}` : `公告：${data.title}`,
    body: [
      data.maintenance ? `${maintenanceLine(data.maintenance, context)}。` : "",
      context.actorName ? `${context.actorName}：` : "",
      data.excerpt,
    ].join(""),
  }),
  channels: (data) => ({ push: data.push ? undefined : "off" }),
});

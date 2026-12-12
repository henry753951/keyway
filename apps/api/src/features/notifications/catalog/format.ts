import { z } from "zod";
import type { RenderContext } from "../topics.ts";

/** Shared pieces of topic data and text. */

// Long names are shortened rather than refused: a notification never fails its transaction.
export const shortText = z.string().transform((value) => value.slice(0, 200));
export const code = z.string().transform((value) => value.slice(0, 60));
export const label = z
  .string()
  .min(1)
  .transform((value) => value.slice(0, 120));

export function formatDate(iso: string, timeZone: string): string {
  try {
    const date = new Date(iso);
    const day = new Intl.DateTimeFormat("zh-TW", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).format(date);
    const time = new Intl.DateTimeFormat("zh-TW", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
    return `${day} ${time}`;
  } catch {
    return iso;
  }
}
export const by = (context: RenderContext) =>
  context.actorName ? `${context.actorName} ` : "管理員";

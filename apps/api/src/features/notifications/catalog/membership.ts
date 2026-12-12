import { z } from "zod";
import { defineTopic } from "../topics.ts";
import { by, label } from "./format.ts";

/** 成員與應用 topics. Every export is a topic; the catalog collects them all. */

const person = z.object({ username: label, displayName: label });
export const userCreated = defineTopic({
  key: "membership.user_created",
  category: "membership",
  adminOnly: true,
  data: person,
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data, context) => ({
    title: "新帳號等待啟用",
    body: `${by(context)}建立了 ${data.displayName}（@${data.username}），對方接受邀請連結後才會啟用。`,
  }),
});

export const userActivated = defineTopic({
  key: "membership.user_activated",
  category: "membership",
  adminOnly: true,
  data: person,
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data) => ({
    title: "新成員已啟用帳號",
    body: `${data.displayName}（@${data.username}）接受了邀請連結，帳號已啟用。`,
  }),
});

export const appOwnerTransferred = defineTopic({
  key: "membership.app_owner_transferred",
  category: "membership",
  data: z.object({ name: label }),
  url: (subject) => `/admin/apps/a/${subject.id}`,
  render: (data, context) => ({
    title: "你成為應用負責人",
    body: `${by(context)}把「${data.name}」交給你管理，你可以在應用目錄調整它的設定與存取。`,
  }),
});

/** An external person asks to use a route (gateway access v2); its owner, or admins, decide. */
export const guestAccessRequested = defineTopic({
  key: "membership.guest_access_requested",
  category: "membership",
  data: z
    .object({
      app: label,
      email: z.string().max(254),
      name: z.string().max(80).nullable(),
      entryId: z.uuid(),
      /** Admins decide for routes without an owner: their link opens the console. */
      console: z.boolean(),
    })
    .strict(),
  url: (_subject, data) =>
    `/${data.console ? "admin" : "services"}/routes/a/${data.entryId}/access/requests`,
  tag: (subject) => `guest_request:${subject.id}`,
  render: (data) => ({
    title: `${data.name ?? data.email} 想使用「${data.app}」`,
    body: `${data.name ? `${data.email} · ` : ""}外部人員的申請，到「申請」核准或拒絕。`,
  }),
});

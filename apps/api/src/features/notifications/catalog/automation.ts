import { z } from "zod";
import { defineTopic } from "../topics.ts";
import { by, label } from "./format.ts";

const account = z.object({ username: label, displayName: label });
const management = {
  category: "membership",
  adminOnly: true,
  fixedChannels: ["inbox"],
  url: (subject: { id: string }) => `/admin/users/u/${subject.id}`,
} as const;

export const automationCreated = defineTopic({
  ...management,
  key: "membership.automation_created",
  data: account,
  render: (data, context) => ({
    title: "已建立自動化測試帳號",
    body: `${by(context)}建立了 ${data.displayName}（@${data.username}）。`,
  }),
});
export const automationKeyReplaced = defineTopic({
  ...management,
  key: "membership.automation_key_replaced",
  data: account.extend({ keyLabel: label }),
  render: (data, context) => ({
    title: "已更換自動化測試金鑰",
    body: `${by(context)}更換了 @${data.username} 的金鑰「${data.keyLabel}」。原有登入已結束。`,
  }),
});
export const automationSignedIn = defineTopic({
  ...management,
  key: "membership.automation_signed_in",
  data: account.extend({ keyLabel: label }),
  render: (data) => ({
    title: "自動化測試帳號已登入",
    body: `${data.displayName}（@${data.username}）使用金鑰「${data.keyLabel}」登入 CLI。`,
  }),
});
export const automationRevoked = defineTopic({
  ...management,
  key: "membership.automation_revoked",
  data: account,
  render: (data, context) => ({
    title: "已撤銷自動化測試帳號",
    body: `${by(context)}撤銷了 ${data.displayName}（@${data.username}）的金鑰並結束所有登入。`,
  }),
});

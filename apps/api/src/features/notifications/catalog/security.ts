import { z } from "zod";
import { defineTopic } from "../topics.ts";
import { by, formatDate, label, shortText } from "./format.ts";

/** 安全 topics. Every export is a topic; the catalog collects them all. */

export const newSignIn = defineTopic({
  key: "security.new_sign_in",
  category: "security",
  data: z.object({
    device: label,
    method: z.enum(["INVITE", "DEVICE", "EMAIL", "PASSKEY", "GITHUB", "DISCORD"]),
    ipAddress: z.string().max(64).nullable(),
    at: z.iso.datetime(),
  }),
  url: () => "/security/sessions",
  render: (data, context) => {
    // Latin names get spaces around them, as elsewhere in the dashboard's copy.
    const method = {
      DEVICE: "其他裝置核准",
      INVITE: "邀請連結",
      EMAIL: " Email 驗證碼 ",
      PASSKEY: " Passkey ",
      GITHUB: " GitHub ",
      DISCORD: " Discord ",
    };
    return {
      title: "新裝置登入",
      body: `${formatDate(data.at, context.timeZone)} 以${method[data.method]}從 ${data.device}${
        data.ipAddress ? `（${data.ipAddress}）` : " "
      }登入了你的帳號。若不是你，請立即登出該裝置並檢查登入方式。`,
    };
  },
});

export const passkeyAdded = defineTopic({
  key: "security.passkey_added",
  category: "security",
  data: z.object({ provider: z.string().max(80).nullable() }),
  url: () => "/security/passkeys",
  render: (data) => ({
    title: "已新增 Passkey",
    body: `你的帳號新增了一把${data.provider ? ` ${data.provider} 的` : ""} Passkey。若不是你，請立即移除並登出所有裝置。`,
  }),
});

export const passkeyRemoved = defineTopic({
  key: "security.passkey_removed",
  category: "security",
  data: z.object({ name: z.string().max(80).nullable() }),
  url: () => "/security/passkeys",
  render: (data) => ({
    title: "已移除 Passkey",
    body: `你的帳號移除了一把 Passkey${data.name ? `（${data.name}）` : ""}。若不是你，請立即檢查登入裝置。`,
  }),
});

const mfaChangeText = {
  enabled: "已啟用驗證器，登入時需要輸入驗證碼。",
  disabled: "已關閉驗證器與復原碼。",
  recovery_codes: "已重新產生復原碼，舊的復原碼不能再使用。",
  admin_reset: "管理員已重設你的驗證器與復原碼，並登出所有裝置。請重新登入後再設定驗證器。",
} as const;
export const mfaChanged = defineTopic({
  key: "security.mfa_changed",
  category: "security",
  data: z.object({
    change: z.enum(["enabled", "disabled", "recovery_codes", "admin_reset"]),
    reason: shortText.optional(),
  }),
  url: () => "/security/authenticator",
  render: (data) => ({
    title: "驗證方式已變更",
    body: `${mfaChangeText[data.change]}${data.reason ? `原因：${data.reason}。` : ""}若您不知情，請立即聯絡管理員。`,
  }),
});

export const linkedAccountChanged = defineTopic({
  key: "security.linked_account_changed",
  category: "security",
  data: z.object({
    provider: z.enum(["github", "discord"]),
    change: z.enum(["linked", "unlinked"]),
  }),
  url: () => "/security/linked",
  render: (data) => {
    const name = data.provider === "github" ? "GitHub" : "Discord";
    return data.change === "linked"
      ? { title: `已連結 ${name}`, body: `你的帳號已連結 ${name}，之後可以用它登入。` }
      : { title: `已解除 ${name}`, body: `你的帳號已解除與 ${name} 的連結。` };
  },
});

export const emailChanged = defineTopic({
  key: "security.email_changed",
  category: "security",
  data: z.object({ email: z.email().max(254), verified: z.boolean().optional() }),
  url: () => "/account",
  render: (data, context) => ({
    title: "Email 已變更",
    body: data.verified
      ? "新信箱已驗證，其他裝置已登出。"
      : `${by(context)}把你的 Email 改為 ${data.email}，需要再驗證一次。`,
  }),
});

export const accessTokenExpiring = defineTopic({
  key: "security.access_token_expiring",
  category: "security",
  data: z.object({
    name: label,
    kind: z.enum(["PERSONAL", "SERVICE"]),
    expiresAt: z.iso.datetime(),
  }),
  url: (_subject, data) => (data.kind === "PERSONAL" ? "/security/tokens" : "/admin/tokens"),
  render: (data, context) => ({
    title: "存取權杖快到期",
    body: `${data.kind === "SERVICE" ? "服務" : ""}權杖「${data.name}」將於 ${formatDate(
      data.expiresAt,
      context.timeZone,
    )} 到期，到期後使用它的工具會無法連線。需要時請建立新權杖。`,
  }),
});

export const apiTokenExpiring = defineTopic({
  key: "security.api_token_expiring",
  category: "security",
  data: z.object({ name: label, expiresAt: z.iso.datetime() }),
  url: () => "/security/tokens",
  render: (data, context) => ({
    title: "API 權杖快到期",
    body: `API 權杖「${data.name}」將於 ${formatDate(
      data.expiresAt,
      context.timeZone,
    )} 到期，到期後使用它的腳本會無法呼叫 API。需要時請建立新權杖。`,
  }),
});

/** CLI approval is interactive. Neither the user code nor the matching number is delivered. */
export const cliLoginRequest = defineTopic({
  key: "cli.login_request",
  category: "security",
  fixedChannels: ["inbox", "push"],
  data: z.strictObject({ deviceName: z.string().min(1).max(128).nullable() }),
  url: () => "/device",
  render: (data) => ({
    title: data.deviceName
      ? `要讓 Keyway CLI 在「${data.deviceName}」登入？`
      : "要讓 Keyway CLI 在新裝置登入？",
    body: "請輸入終端機的裝置代碼，再選擇畫面上的數字。若非本人操作，請忽略。",
  }),
});

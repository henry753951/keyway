import { z } from "zod";
import { defineTopic } from "../topics.ts";
import { by, label } from "./format.ts";

/** 帳號與權限 topics. Every export is a topic; the catalog collects them all. */

export const accountActivated = defineTopic({
  key: "account.activated",
  category: "account",
  data: z.object({ by: z.enum(["self", "admin"]) }),
  url: () => "/",
  render: (data, context) => ({
    title: "帳號已啟用",
    body:
      data.by === "self"
        ? "你的 Keyway 帳號已啟用，可以開始使用獲准的應用。"
        : `${by(context)}已重新啟用你的 Keyway 帳號。`,
  }),
});

export const accountRolesChanged = defineTopic({
  key: "account.roles_changed",
  category: "account",
  data: z.object({ added: z.array(label).max(20), removed: z.array(label).max(20) }),
  url: () => "/account",
  render: (data, context) => ({
    title: "你的角色已變更",
    body: [
      `${by(context)}調整了你的角色，可使用的應用可能不同。`,
      data.added.length ? `新增：${data.added.join("、")}。` : "",
      data.removed.length ? `移除：${data.removed.join("、")}。` : "",
    ].join(""),
  }),
});

export const nasEnabled = defineTopic({
  key: "account.nas_enabled",
  category: "account",
  data: z.object({ username: label }),
  url: () => "/account/nas",
  render: (data) => ({
    title: "NAS 帳號已開通",
    body: `NAS 帳號 ${data.username} 已可使用；第一次使用前請在入口設定 SMB 密碼。`,
  }),
});

export const nasDisabled = defineTopic({
  key: "account.nas_disabled",
  category: "account",
  data: z.object({ username: label }),
  url: () => "/account/nas",
  render: (data) => ({
    title: "NAS 帳號已停用",
    body: `NAS 帳號 ${data.username} 已停用，無法再登入或連線 SMB。`,
  }),
});

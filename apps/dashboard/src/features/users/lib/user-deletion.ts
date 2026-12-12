import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";
export type UserDeletion = components["schemas"]["UserDeletion"];
export const getUserDeletion = async (id: string) =>
  parseAs(schemas.UserDeletion)(await request(`/admin/users/${encodeURIComponent(id)}/deletion`));
export const deleteUser = async (id: string) =>
  parseAs(schemas.UserDeleted)(
    await request(`/admin/users/${encodeURIComponent(id)}/delete`, { method: "POST" }),
  );
const followUps = "/admin/user-deletion-follow-ups";
export const getFollowUps = async (signal: AbortSignal) =>
  parseAs(schemas.UserDeletionFollowUps)(await request(followUps, { signal })).items;
export const reviewFollowUp = (id: string) =>
  request(`${followUps}/${encodeURIComponent(id)}/resolve`, { method: "POST" });
export function userDeletionLines(p: UserDeletion) {
  const removed = [`Keyway 帳號 @${p.user.username}`, "通知與個人設定"];
  for (const [count, name] of [
    [p.sessions, "個登入階段"],
    [p.passkeys, "個 Passkey"],
    [p.apiTokens, "個 API 權杖"],
    [p.accessTokens, "個存取權杖"],
    [p.pushDevices, "台裝置的推播設定"],
  ] as const)
    if (count) removed.push(`${count} ${name}`);
  if (p.roles.length) removed.push(`角色指派（${p.roles.join("、")}）`);
  const changed: string[] = [];
  const kept = ["稽核紀錄"];
  if (p.nas) {
    if (p.nas.action === "disable") changed.push(`停用 NAS 帳號 ${p.nas.username}`);
    kept.push(`NAS 帳號 ${p.nas.username}、家目錄與檔案`);
  }
  if (p.signInLinks.length) kept.push(`外部帳號（${p.signInLinks.join("、")}）`);
  if (p.announcements) kept.push(`${p.announcements} 則公告`);
  return { removed, changed, kept };
}

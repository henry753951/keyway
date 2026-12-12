import { ApiError, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { errorMessage } from "@/lib/errors";

/** 系統設定 › 角色: team roles and the fixed system roles. */
export type Role = components["schemas"]["Role"];
export type RoleDetail = components["schemas"]["RoleDetail"];
export type RoleDeletion = components["schemas"]["RoleDeletion"];

const parseRole = parseAs(schemas.Role);

export async function loadRoles(signal: AbortSignal): Promise<Role[]> {
  return parseAs(schemas.Roles)(await request("/admin/roles", { signal })).roles;
}

export async function loadRole(id: string, signal: AbortSignal): Promise<RoleDetail> {
  return parseAs(schemas.RoleDetail)(
    await request(`/admin/roles/${encodeURIComponent(id)}`, { signal }),
  );
}

const json = (body: unknown) => ({
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function createRole(name: string): Promise<Role> {
  return parseRole(await request("/admin/roles", { method: "POST", ...json({ name }) }));
}

export async function renameRole(id: string, name: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}`, { method: "PATCH", ...json({ name }) });
}

export async function addRoleMember(id: string, userId: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}/members`, {
    method: "POST",
    ...json({ userId }),
  });
}

export async function removeRoleMember(id: string, userId: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

export async function roleDeletion(id: string): Promise<RoleDeletion> {
  return parseAs(schemas.RoleDeletion)(
    await request(`/admin/roles/${encodeURIComponent(id)}/deletion`),
  );
}

export async function deleteRole(id: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}/delete`, { method: "POST" });
}

const roleErrors: Record<string, string> = {
  recent_login_required: "請重新登入再修改角色。",
  role_in_use: "請先移除應用、目錄、連結或公告中的角色設定。",
  name_taken: "已經有同名的角色。",
  system_role: "系統角色不能修改或刪除。",
  unknown_person: "找不到這個人，請重新選擇。",
  not_found: "這個角色已被刪除。",
};

export function roleErrorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code && roleErrors[failure.code])
    return roleErrors[failure.code]!;
  return errorMessage(failure, fallback);
}

import { assignedRoles, type AssignedRole } from "@/api/contract";
import type { Role } from "@/components/settings-page";

/** Readable names for the roles Keyway assigns. */
export const roleLabel: Record<AssignedRole, string> = {
  member: "成員",
  admin: "管理員",
};
export const roleChoices: Role[] = assignedRoles.map((key) => ({ key, label: roleLabel[key] }));
export const roleText = (keys: string[]) =>
  keys.length ? keys.map((key) => roleLabel[key as AssignedRole] ?? key).join("、") : "未選擇";

export const isApplicationRole = (role: string) =>
  assignedRoles.some((key) => key === role) || /^team:[a-f0-9]{8}$/.test(role);

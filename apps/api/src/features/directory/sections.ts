import { LAB_OWNER_ROLE } from "../admin/app-access.ts";
export const roleName = (role: { key: string; label: string }) =>
  role.key === LAB_OWNER_ROLE ? "管理員" : role.label;

/** Where new apps land unless another category is chosen; matches the admin category list. */
const UNCATEGORIZED = "未分類";

/**
 * Where an app is listed (應用, the directory, the status page), one rule everywhere:
 * - `category`: it has a public category (anything but 未分類);
 * - `member`: no category, and a person owns it (administrators too: their own apps are theirs,
 *   by default) or a team role (shown together as 成員的應用, each with its owner);
 * - `uncategorized`: no category and administrator-managed (未分類).
 * The lists show the categories first, then 成員的應用, then 未分類.
 */
export type AppSection = "category" | "member" | "uncategorized";

export function appSection(app: {
  category: string | null;
  owner?: { id: string } | null;
  ownerRole?: { key: string } | null | undefined;
}): AppSection {
  const category = app.category?.trim() ?? "";
  if (category && category !== UNCATEGORIZED) return "category";
  return app.owner || (app.ownerRole && app.ownerRole.key !== LAB_OWNER_ROLE)
    ? "member"
    : "uncategorized";
}

/** The owning role's fields every list needs (beside `ownerView`). */
export const ownerRoleView = {
  select: { id: true, key: true, label: true, team: true },
} as const;

/** The owning person's fields every list needs. */
export const ownerView = { select: { id: true, displayName: true } } as const;

export type ListOwner =
  | { kind: "person"; id: string; name: string }
  | { kind: "role"; id: string; key: string; name: string };

/** Who owns the app, as the lists show it: the person, or the role (`管理員` for the lab's). */
export function listOwner(app: {
  owner?: { id: string; displayName: string } | null;
  ownerRole?: { id: string; key: string; label: string; team: boolean } | null;
}): ListOwner | null {
  if (app.owner) return { kind: "person", id: app.owner.id, name: app.owner.displayName };
  if (!app.ownerRole) return null;
  return {
    kind: "role",
    id: app.ownerRole.id,
    key: app.ownerRole.key,
    name: roleName(app.ownerRole),
  };
}

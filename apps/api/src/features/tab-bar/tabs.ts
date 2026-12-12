import { z } from "@hono/zod-openapi";

/**
 * The phone tab bar (dashboard docs/UI-PATTERNS.md, 手機分頁列): each person may choose the four
 * entries before 更多, per context. An entry is the page's route path; only pages the dashboard
 * offers as a tab are allowed. 帳號安全 belongs to 個人 (/account) and is never a tab of its own.
 * The dashboard keeps the same lists in app/tab-bar.ts.
 */
export const workspaceTabIds = [
  "/account",
  "/",
  "/notifications",
  "/services/apps",
  "/announcements",
  "/status",
  "/services/routes",
] as const;
export const consoleTabIds = [
  "/admin",
  "/",
  "/admin/users",
  "/admin/apps",
  "/admin/routes",
  "/admin/nas",
  "/admin/tokens",
  "/admin/notifications",
  "/admin/roles",
  "/admin/sign-in",
  "/admin/sync",
  "/admin/audit",
] as const;
export const TAB_COUNT = 4;

/** Exactly four different entries, or none (the default order). */
const choice = <T extends readonly [string, ...string[]]>(ids: T) =>
  z
    .array(z.enum(ids))
    .refine((tabs) => tabs.length === 0 || tabs.length === TAB_COUNT, {
      message: `Choose ${TAB_COUNT} tabs, or none for the default`,
    })
    .refine((tabs) => new Set(tabs).size === tabs.length, { message: "Tabs must differ" });

export const tabBarSchema = z
  .object({ workspace: choice(workspaceTabIds), console: choice(consoleTabIds) })
  .openapi("TabBar");
export const tabBarUpdateSchema = z
  .discriminatedUnion("context", [
    z.object({ context: z.literal("workspace"), tabs: choice(workspaceTabIds) }).strict(),
    z.object({ context: z.literal("console"), tabs: choice(consoleTabIds) }).strict(),
  ])
  .openapi("TabBarUpdate");

export type TabBar = z.infer<typeof tabBarSchema>;

/**
 * What is stored, as the contract allows it: a stored choice that is no longer valid (a page
 * that stopped being a tab) falls back to the default rather than failing the person's /me.
 */
export function tabBarOf(user: { workspaceTabs: string[]; consoleTabs: string[] }): TabBar {
  const valid = <T extends string>(stored: string[], ids: readonly T[]): T[] => {
    const tabs = stored.filter((id): id is T => (ids as readonly string[]).includes(id));
    return tabs.length === TAB_COUNT && new Set(tabs).size === TAB_COUNT ? tabs : [];
  };
  return {
    workspace: valid(user.workspaceTabs, workspaceTabIds),
    console: valid(user.consoleTabs, consoleTabIds),
  };
}

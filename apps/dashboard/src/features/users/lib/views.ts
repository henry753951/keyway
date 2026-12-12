import { useNestedPages } from "@/lib/nested-pages";

export const USERS_BASE = "/admin/users";

/** An account's tabs, each its own URL. */
export const userTabs = ["overview", "roles", "security", "nas", "activity"] as const;
export type UserTab = (typeof userTabs)[number];
export const userTabLabel: Record<UserTab, string> = {
  overview: "概覽",
  roles: "角色",
  security: "登入與安全",
  nas: "NAS",
  activity: "活動",
};

/** One change on its own page, under the tab it belongs to. */
export const userSections = ["status", "username", "email", "mfa"] as const;
export type UserSection = (typeof userSections)[number];
export const userSectionLabel: Record<UserSection, string> = {
  status: "帳號狀態",
  username: "使用者名稱",
  email: "Email",
  mfa: "重設驗證器",
};
export const sectionTab = (section: UserSection): UserTab =>
  section === "mfa" ? "security" : "overview";

/** The pages inside 成員, from the URL below /admin/users. */
export type View =
  | { name: "list" }
  | { name: "new" }
  | { name: "user"; id: string; tab: UserTab }
  | { name: "section"; id: string; section: UserSection };

export function parseView(pathname: string): View {
  const parts = pathname.slice(USERS_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "u" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1])) {
    const id = parts[1];
    const section = userSections.find((value) => value === parts[2]);
    if (section) return { name: "section", id, section };
    const tab = userTabs.find((value) => value === parts[2]) ?? "overview";
    return { name: "user", id, tab };
  }
  return { name: "list" };
}

export function viewPath(view: View): string {
  switch (view.name) {
    case "list":
      // The list's filters stay in its query; other pages have none.
      return USERS_BASE;
    case "new":
      return `${USERS_BASE}/new`;
    case "user":
      return view.tab === "overview"
        ? `${USERS_BASE}/u/${view.id}`
        : `${USERS_BASE}/u/${view.id}/${view.tab}`;
    case "section":
      return `${USERS_BASE}/u/${view.id}/${view.section}`;
  }
}

/** Slide only between levels: the list, an account (any tab), a change. */
export const viewDepth = (view: View) =>
  view.name === "list" ? 0 : view.name === "section" ? 2 : 1;

export const useUserPages = () => useNestedPages(parseView, viewPath);

import type { Crumb } from "@/components/breadcrumbs";

/** Breadcrumbs of the person's own pages: 我的工作區 › section › …levels. */
const workspace: Crumb = { label: "我的工作區", href: "/" };

export const securityCrumbs = (...levels: Crumb[]): Crumb[] => [
  workspace,
  { label: "帳號安全", href: "/security" },
  ...levels,
];

export const accountCrumbs = (...levels: Crumb[]): Crumb[] => [
  workspace,
  { label: "個人資料", href: "/account" },
  ...levels,
];

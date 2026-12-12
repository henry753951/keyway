import { timedImport } from "@/lib/slow-requests";
import { lazy } from "react";
import type { RoutePath } from "./routes";

const loadAppsPage = () =>
  import("@/features/apps/pages/apps-page").then((module) => ({ default: module.AppsPage }));
export const AppsPage = lazy(timedImport("/chunk/apps-page", loadAppsPage));

// 個人資料 › 個人資料 · 通知設定 · NAS 帳號: one section, so its tabs never reload.
const loadAccountSection = () =>
  import("@/features/account/account-section").then((module) => ({
    default: module.AccountSection,
  }));
export const AccountSection = lazy(timedImport("/chunk/account-section", loadAccountSection));
const loadNasAdminPage = () =>
  import("@/features/nas/admin-page").then((module) => ({ default: module.NasAdminPage }));
export const NasAdminPage = lazy(timedImport("/chunk/nas-admin-page", loadNasAdminPage));
const loadAdminTokensPage = () =>
  import("@/features/access-tokens/tokens-page").then((module) => ({
    default: module.AdminTokensPage,
  }));
export const AdminTokensPage = lazy(timedImport("/chunk/admin-tokens-page", loadAdminTokensPage));

const loadAnnouncementsPage = () =>
  import("@/features/announcements/announcements-page").then((module) => ({
    default: module.AnnouncementsPage,
  }));
export const AnnouncementsPage = lazy(
  timedImport("/chunk/announcements-page", loadAnnouncementsPage),
);

const loadInboxPage = () =>
  import("@/features/notifications/inbox-page").then((module) => ({ default: module.InboxPage }));
export const InboxPage = lazy(timedImport("/chunk/inbox-page", loadInboxPage));

// 帳號安全 and its sub-nav: one section, so its tabs never reload.
const loadSecuritySection = () =>
  import("@/features/account/security-section").then((module) => ({
    default: module.SecuritySection,
  }));
export const SecuritySection = lazy(timedImport("/chunk/security-section", loadSecuritySection));

// Also the recovery screen (an administrator reset the authenticator).
const loadRecoveryScreen = () =>
  import("@/features/account/pages/recovery-screen").then((module) => ({
    default: module.RecoveryScreen,
  }));
export const RecoveryScreen = lazy(timedImport("/chunk/recovery-screen", loadRecoveryScreen));

const loadUsersPage = () =>
  import("@/features/users/pages/users-page").then((module) => ({ default: module.UsersPage }));
export const UsersPage = lazy(timedImport("/chunk/users-page", loadUsersPage));

// 應用目錄 and 應用路由 are two lists over the same entry pages.
const loadCatalogPage = () =>
  import("@/features/catalog/catalog-page").then((module) => ({
    default: module.CatalogPage,
  }));
export const CatalogPage = lazy(timedImport("/chunk/catalog-page", loadCatalogPage));

const loadSyncPage = () =>
  import("@/features/operations/pages/sync-page").then((module) => ({ default: module.SyncPage }));
export const SyncPage = lazy(timedImport("/chunk/sync-page", loadSyncPage));

const loadNotificationLogPage = () =>
  import("@/features/notifications/log-page").then((m) => ({
    default: m.AdminNotificationLogPage,
  }));
export const NotificationLogPage = lazy(
  timedImport("/chunk/notification-log-page", loadNotificationLogPage),
);
const loadStatusPage = () =>
  import("@/features/service-status").then((m) => ({ default: m.StatusPage }));
export const StatusPage = lazy(timedImport("/chunk/status-page", loadStatusPage));
const loadRolesPage = () => import("@/features/operations/pages/roles-page");
export const RolesPage = lazy(timedImport("/chunk/roles-page", loadRolesPage));
const loadSignInProtectionPage = () =>
  import("@/features/operations/pages/sign-in-protection-page").then((module) => ({
    default: module.SignInProtectionPage,
  }));
export const SignInProtectionPage = lazy(
  timedImport("/chunk/sign-in-protection-page", loadSignInProtectionPage),
);

const loadAuditPage = () =>
  import("@/features/operations/pages/audit-page").then((module) => ({
    default: module.AuditPage,
  }));
export const AuditPage = lazy(timedImport("/chunk/audit-page", loadAuditPage));

const loadGatewayDocsPage = () =>
  import("@/features/integration-docs/gateway-docs-page").then((module) => ({
    default: module.GatewayDocsPage,
  }));
export const GatewayDocsPage = lazy(timedImport("/chunk/gateway-docs-page", loadGatewayDocsPage));

const loadConsoleOverview = () =>
  import("@/features/overview/console-overview").then((module) => ({
    default: module.ConsoleOverview,
  }));
export const ConsoleOverview = lazy(timedImport("/chunk/console-overview", loadConsoleOverview));

const loaders: Record<RoutePath, () => Promise<unknown>> = {
  "/": loadAppsPage,
  "/admin": loadConsoleOverview,
  "/services/apps": loadCatalogPage,
  "/services/routes": loadCatalogPage,
  "/account": loadAccountSection,
  "/account/nas": loadAccountSection,
  "/account/notifications": loadAccountSection,
  "/account/app-consents": loadAccountSection,
  "/notifications": loadInboxPage,
  "/announcements": loadAnnouncementsPage,
  "/admin/nas": loadNasAdminPage,
  "/security/tokens": loadSecuritySection,
  "/admin/tokens": loadAdminTokensPage,
  "/security": loadSecuritySection,
  "/security/passkeys": loadSecuritySection,
  "/security/authenticator": loadSecuritySection,
  "/security/linked": loadSecuritySection,
  "/security/sessions": loadSecuritySection,
  "/admin/users": loadUsersPage,
  "/admin/apps": loadCatalogPage,
  "/admin/routes": loadCatalogPage,
  "/admin/notifications": loadNotificationLogPage,
  "/status": loadStatusPage,
  "/admin/roles": loadRolesPage,
  "/admin/sign-in": loadSignInProtectionPage,
  "/admin/sync": loadSyncPage,
  "/admin/audit": loadAuditPage,
  "/docs/gateway": loadGatewayDocsPage,
};

/** Native module caching shares pointer preparation with React.lazy's import. */
export function prepareRouteComponent(route: RoutePath): Promise<unknown> {
  return loaders[route]().catch(() => undefined);
}

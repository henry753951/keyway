import { PasskeyIcon } from "@/components/passkey-icon";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getOAuthProviders } from "@/api/client";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import {
  Bot,
  LayoutList,
  Link2,
  MonitorSmartphone,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@/components/page-layout";
import { TabCount } from "@/components/resource-tabs";
import { SectionLayout } from "@/components/section-layout";
import { ViewTransition } from "@/components/view-transition";
import { MyTokensPage } from "@/features/access-tokens/tokens-page";
import { usePathname } from "@/hooks/use-pathname";
import { securityCrumbs } from "./crumbs";
import { AuthenticatorPage } from "./pages/authenticator-page";
import { LinkedAccountsPage } from "./pages/linked-accounts-page";
import { PasskeysPage } from "./pages/passkeys-page";
import { SecurityOverviewPage, useSecurityChecks } from "./pages/security-overview-page";
import { SessionsPage } from "./pages/sessions-page";
import { pendingChecks } from "./security-checks";

type SecurityTab = "overview" | "passkeys" | "authenticator" | "linked" | "sessions" | "tokens";

/** The sub-pages. */
const tabs: {
  value: SecurityTab;
  label: string;
  href: RoutePath;
  icon: LucideIcon;
}[] = [
  { value: "overview", label: "概覽", href: "/security", icon: LayoutList },
  {
    value: "passkeys",
    label: "Passkey",
    href: "/security/passkeys",
    icon: PasskeyIcon,
  },
  {
    value: "authenticator",
    label: "驗證器",
    href: "/security/authenticator",
    icon: Smartphone,
  },
  {
    value: "linked",
    label: "連結帳號",
    href: "/security/linked",
    icon: Link2,
  },
  {
    value: "sessions",
    label: "登入裝置",
    href: "/security/sessions",
    icon: MonitorSmartphone,
  },
  { value: "tokens", label: "權杖", href: "/security/tokens", icon: Bot },
];

const tabOf = (route: RoutePath): SecurityTab =>
  tabs.find((tab) => tab.href === route)?.value ?? "overview";

/**
 * 帳號安全 (/security/**), a SectionLayout: tabs (or a split view) on wide screens, a drill-in
 * list on phones, where the section's own page is the settings-style overview. Pages below a
 * tab (a Passkey, a token, 建立權杖) have their own header and breadcrumbs, and slide in.
 *
 * Every tab's read starts when the section opens, so switching tabs never waits.
 */
export function SecuritySection({
  route,
  me,
  onLogout,
}: {
  route: RoutePath;
  me: Me;
  onLogout: () => void;
}) {
  const pathname = usePathname();
  const tab = tabOf(route);
  const current = tabs.find((item) => item.value === tab)!;
  const atTab = pathname === current.href;
  const client = useQueryClient();
  // The checklist's reads are every tab's reads; its count is the 概覽 badge.
  const { checks } = useSecurityChecks();
  const refreshing =
    useIsFetching({ queryKey: ["account"] }) + useIsFetching({ queryKey: ["access-tokens"] }) > 0;
  useEffect(() => {
    void client.prefetchQuery({
      queryKey: ["oauth-providers"],
      queryFn: ({ signal }) => getOAuthProviders(signal),
    });
  }, [client]);

  let content;
  switch (tab) {
    case "overview":
      content = <SecurityOverviewPage />;
      break;
    case "passkeys":
      content = <PasskeysPage />;
      break;
    case "authenticator":
      content = <AuthenticatorPage />;
      break;
    case "linked":
      content = <LinkedAccountsPage />;
      break;
    case "sessions":
      content = <SessionsPage onLogout={onLogout} />;
      break;
    case "tokens":
      content = <MyTokensPage />;
      break;
  }

  const shown = tabs;
  return (
    <ViewTransition viewKey={atTab ? "tabs" : `below/${tab}`} depth={atTab ? 0 : 1}>
      {atTab ? (
        <SectionLayout
          label="帳號安全頁面"
          title="帳號安全"
          crumbs={securityCrumbs()}
          header={
            <PageHeader
              breadcrumbs={securityCrumbs()}
              title="帳號安全"
              description={`${me.displayName}（@${me.username}）的登入方式與裝置。`}
              refreshing={refreshing}
            />
          }
          pages={shown.map((item) => ({
            ...item,
            badge:
              item.value === "overview" ? <TabCount value={pendingChecks(checks)} /> : undefined,
          }))}
          value={tab}
          root="overview"
          phoneRoot="content"
        >
          {content}
        </SectionLayout>
      ) : (
        content
      )}
    </ViewTransition>
  );
}

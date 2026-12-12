import { PersonalPrefixRow } from "@/features/account/components/personal-prefix-row";
import { DeleteUser } from "./delete-user";
import { Activity, HardDrive, KeyRound, LayoutList, ShieldCheck } from "lucide-react";
import { UsersRound, UserX } from "lucide-react";
import type { ReactNode } from "react";
import type { AdminUser } from "@/api/contract";
import type { Crumb } from "@/components/breadcrumbs";
import { InitialAvatar } from "@/components/initial-avatar";
import { InsetGroup, Row, type RowTone } from "@/components/inset-group";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { EmptyState, PageHeader } from "@/components/page-layout";
import { SectionLayout, withIcons } from "@/components/section-layout";
import { StatusBadge } from "@/components/status-badge";
import type { StatusTone } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { UsernameEditor } from "@/features/account/components/username-editor";
import { nasStatus, getNasOverview } from "@/features/nas/client";
import { nasTone } from "@/features/nas/admin-model";
import { useNasConfigured } from "@/features/nas/use-nas-configured";
import { AuditActivity } from "@/features/operations/audit/activity";
import { useResource } from "@/hooks/use-resource";
import { roleText } from "@/lib/roles";
import {
  sectionTab,
  userSectionLabel,
  userTabLabel,
  userTabs,
  viewPath,
  type UserSection,
  type UserTab,
  type View,
} from "../lib/views";
import { UserEmailSection } from "./user-email";
import {
  nasLabel,
  passkeySummary,
  statusLabel,
  statusTone,
  UserChangeForm,
  UserOverviewTab,
  UserSecurityTab,
  useUser,
  useUserSecurity,
} from "./user-views";

const rowTone: Record<StatusTone, RowTone> = {
  good: "default",
  pending: "default",
  warn: "warn",
  bad: "bad",
  quiet: "muted",
};

export type UserNav = {
  go: (view: View) => void;
  replace: (view: View) => void;
  back: (parent: View) => void;
  crumbs: (levels: Crumb[]) => Crumb[];
};

/**
 * /admin/users/u/<id>/…: the account's header and tabs stay mounted while a tab's content, or
 * a change under it, replaces what is below them.
 */
export function UserScreen({
  id,
  tab: asked,
  section,
  currentUserId,
  nav,
  onChanged,
  onMeChanged,
}: {
  id: string;
  tab: UserTab;
  section?: UserSection;
  currentUserId: string;
  nav: UserNav;
  onChanged: () => void;
  onMeChanged: () => Promise<void>;
}) {
  const [resource, reload] = useUser(id);
  const [securityState] = useUserSecurity(id);
  const nas = useNasConfigured();
  // Without a NAS connector the NAS tab is gone; an old link to it opens 概覽.
  const tab = section ? sectionTab(section) : asked === "nas" && nas === false ? "overview" : asked;
  const user = resource.status === "ready" ? resource.value : null;
  const at = (value: UserTab): View => ({ name: "user", id, tab: value });
  const name = user?.displayName ?? "成員";
  const crumbs = nav.crumbs([
    { label: name, href: viewPath(at("overview")), onNavigate: () => nav.back(at("overview")) },
    ...(section && tab !== "overview"
      ? [{ label: userTabLabel[tab], href: viewPath(at(tab)), onNavigate: () => nav.back(at(tab)) }]
      : []),
    ...(section
      ? [{ label: userSectionLabel[section], href: "" }]
      : tab !== "overview"
        ? [{ label: userTabLabel[tab], href: "" }]
        : []),
  ]);

  if (!user)
    return (
      <>
        <PageHeader breadcrumbs={crumbs} title={name} />
        {resource.status === "error" ? (
          resource.httpStatus === 404 ? (
            <EmptyState
              icon={<UserX />}
              title="找不到這個帳號"
              description="它可能已被移除，或網址不完整。"
              action={
                <Button
                  variant="outline"
                  className="rounded-full"
                  onClick={() => nav.replace({ name: "list" })}
                >
                  回到成員
                </Button>
              }
            />
          ) : (
            <PageState
              status="error"
              message={resource.message}
              onRetry={reload}
              skeleton={<ListSkeleton rows={3} />}
            />
          )
        ) : (
          <PageState status="loading" onRetry={reload} skeleton={<ListSkeleton rows={3} />} />
        )}
      </>
    );

  const changed = () => {
    reload();
    onChanged();
  };
  const toTab = () => nav.back(at(tab));

  // A change is a page of its own, one level below its tab: its title, and its submit on the
  // title's line.
  if (section) {
    const header = (submit?: ReactNode) => (
      <PageHeader breadcrumbs={crumbs} title={userSectionLabel[section]} actions={submit} />
    );
    if (section === "username")
      return (
        <>
          {header()}
          <InsetGroup
            label="使用者名稱"
            footnote="改用新名稱登入；帳號 ID 與 SSO 關聯不變。"
            className="mb-0"
          >
            <Row icon={UsersRound} label="目前" value={`@${user.username}`} />
          </InsetGroup>
          <div className="mt-7">
            <UsernameEditor
              key={user.username}
              username={user.username}
              userId={user.id}
              onChanged={async () => {
                if (user.id === currentUserId) await onMeChanged();
                changed();
                toTab();
              }}
            />
          </div>
        </>
      );
    if (section === "email")
      return (
        <UserEmailSection
          user={user}
          header={header}
          onChanged={() => {
            changed();
            toTab();
          }}
        />
      );
    return (
      <UserChangeForm
        key={`${user.id}:${section}`}
        user={user}
        change={section}
        currentUserId={currentUserId}
        onDone={toTab}
        onChanged={changed}
        header={header}
      />
    );
  }

  const passkeys = securityState.status === "ready" ? securityState.value.passkeys : null;
  let content;
  if (tab === "roles")
    content = (
      <UserChangeForm
        key={`${user.id}:roles:${user.roles.join(",")}`}
        user={user}
        change="roles"
        currentUserId={currentUserId}
        onDone={() => undefined}
        onChanged={changed}
      />
    );
  else if (tab === "security")
    content = <UserSecurityTab user={user} currentUserId={currentUserId} go={nav.go} />;
  else if (tab === "nas")
    content = (
      <>
        <UserNasAccount user={user} />
        <UserChangeForm
          key={`${user.id}:nas:${user.nasTier ?? "NONE"}`}
          user={user}
          change="nas"
          currentUserId={currentUserId}
          onDone={() => undefined}
          onChanged={changed}
        />
      </>
    );
  else if (tab === "activity")
    content = (
      <AuditActivity filters={{ subject: user.id }} link={{ subject: user.id }} selfId={user.id} />
    );
  else
    content = (
      <>
        <UserOverviewTab user={user} go={nav.go} nas={nas === true} />
        <PersonalPrefixRow key={`prefix-${user.id}`} userId={user.id} />
        {user.id !== currentUserId && (
          <DeleteUser
            key={user.id}
            user={user}
            onDeleted={() => {
              onChanged();
              nav.replace({ name: "list" });
            }}
          />
        )}
      </>
    );

  const summaries: Partial<Record<UserTab, string | undefined>> = {
    roles: roleText(user.roles),
    security: passkeys === null ? undefined : `${passkeySummary(passkeys)} Passkey`,
    nas: nasLabel(user.nasTier),
  };
  return (
    <SectionLayout
      label={`${user.displayName} 的頁面`}
      value={tab}
      onSelect={(value) => nav.replace(at(value))}
      pages={withIcons(
        userTabs
          .filter((value) => value !== "nas" || nas === true || tab === "nas")
          .map((value) => ({
            value,
            label: userTabLabel[value],
            href: viewPath(at(value)),
            summary: summaries[value],
            tone:
              value === "security" && passkeys === 0 && user.status === "ACTIVE"
                ? "warn"
                : undefined,
          })),
        {
          overview: LayoutList,
          roles: ShieldCheck,
          security: KeyRound,
          nas: HardDrive,
          activity: Activity,
        },
        LayoutList,
      )}
      title={user.displayName}
      crumbs={tab === "overview" ? crumbs : crumbs.slice(0, -1)}
      root="overview"
      phoneRoot="list+content"
      header={
        <PageHeader
          breadcrumbs={crumbs}
          title={
            <span className="inline-flex items-center gap-3">
              <InitialAvatar name={user.displayName} className="size-9 text-sm" />
              {user.displayName}
            </span>
          }
          navTitle={user.displayName}
          status={
            // Active is the normal state: only 待啟用 and 停用 are named.
            user.status === "ACTIVE" ? undefined : (
              <StatusBadge label={statusLabel[user.status]} tone={statusTone[user.status]} />
            )
          }
          description={`@${user.username} · ${user.email}`}
          resourceId={{ value: user.id, label: "帳號 ID" }}
          refreshing={resource.status === "ready" && resource.refreshing}
          className="lg:mb-6"
        />
      }
    >
      {content}
    </SectionLayout>
  );
}

/** The NAS account Keyway made for this person, if any, and a way to its page. */
function UserNasAccount({ user }: { user: AdminUser }) {
  const [overview] = useResource(getNasOverview, ["nas", "admin"], true, true);
  if (overview.status !== "ready") return null;
  const account = overview.value.items.find((item) => item.userId === user.id);
  if (!account) return null;
  return (
    <InsetGroup caption="NAS 帳號">
      <Row
        icon={HardDrive}
        label={account.username}
        detail={account.tier === "ADMIN" ? "NAS 管理員" : "NAS 一般成員"}
        value={nasStatus[account.status]}
        tone={rowTone[nasTone[account.status]]}
        href={`/admin/nas/${account.userId}`}
      />
    </InsetGroup>
  );
}

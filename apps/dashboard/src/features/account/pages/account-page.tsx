import { ProjectLinks } from "@/components/project-links";
import { BadgeCheck, Hash, Mail, Shield, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { InitialAvatar } from "@/components/initial-avatar";
import { InsetGroup, Row } from "@/components/inset-group";
import { CopyButton } from "@/features/nas/copy-button";
import { roleText } from "@/lib/roles";
import { PersonalPrefixRow } from "../components/personal-prefix-row";
import { EmailEditor } from "../email/email-editor";
import { UsernameEditor } from "../components/username-editor";

const statusLabels: Record<Me["status"], string> = {
  ACTIVE: "啟用",
  PENDING: "待啟用",
  DISABLED: "停用",
};

/**
 * 個人資料 › 個人資料 (a tab of the account section): profile, identifiers and platform roles.
 * 通知設定 and NAS 帳號 are the section's other tabs.
 */
export function AccountPage({
  me,
  goTo,
  onMeChanged,
}: {
  me: Me;
  goTo: (path: RoutePath) => void;
  onMeChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<"username" | "email" | null>(null);
  const settings = useRef<HTMLDivElement>(null);
  function closeEditor() {
    const href = `#${editing}`;
    setEditing(null);
    setTimeout(
      () => settings.current?.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)?.focus(),
      0,
    );
  }
  return (
    <>
      <div ref={settings}>
        <InsetGroup label="帳號資料">
          <Row
            leading={<InitialAvatar name={me.displayName} className="size-12 text-base" />}
            label={<span className="text-[17px] font-semibold">{me.displayName}</span>}
            detail={`@${me.username}`}
            // Active is the normal state: only another state is named.
            value={me.status === "ACTIVE" ? undefined : statusLabels[me.status]}
            tone="warn"
          />
        </InsetGroup>
        <InsetGroup caption="帳號" info="變更使用者名稱或 Email 不會改變帳號 ID。">
          <Row
            icon={UserRound}
            label="使用者名稱"
            value={`@${me.username}`}
            href="#username"
            onNavigate={() => setEditing("username")}
          />
          <Row
            icon={Mail}
            label="Email"
            value={me.email}
            href="#email"
            onNavigate={() => setEditing("email")}
          />
          <PersonalPrefixRow />
          <Row
            icon={Hash}
            label="帳號 ID"
            value={<span className="font-mono text-[13px]">{me.id.slice(0, 8)}</span>}
            trailing={<CopyButton value={me.id} label="帳號 ID" />}
          />
        </InsetGroup>
        <InsetGroup caption="權限" info="角色由管理員設定；各應用內的資料權限依該應用設定。">
          <Row
            icon={BadgeCheck}
            label="角色"
            value={me.roles.length ? roleText(me.roles) : "沒有"}
          />
          <Row
            icon={Shield}
            label="帳號安全"
            href="/security"
            onNavigate={() => goTo("/security")}
          />
        </InsetGroup>
        <footer className="my-5 text-center text-xs text-muted-foreground">
          <ProjectLinks />
        </footer>
      </div>
      <EmailEditor
        open={editing === "email"}
        email={me.email}
        onClose={closeEditor}
        onChanged={onMeChanged}
      />
      <UsernameEditor
        open={editing === "username"}
        username={me.username}
        onClose={closeEditor}
        onChanged={async () => {
          await onMeChanged();
          closeEditor();
        }}
      />
    </>
  );
}

import { useQuery } from "@tanstack/react-query";
import { m, useReducedMotion } from "motion/react";
import { useDeferredValue, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError, createUser, getUsers } from "@/api/client";
import { isAssignedRole, type AdminUser } from "@/api/contract";
import { CheckRows } from "@/components/choice-rows";
import { FieldRow, InsetGroup, insetControl, Row, ToggleRow } from "@/components/inset-group";
import { SaveBar } from "@/components/settings-page";
import { StepHeading, StepList } from "@/components/step-list";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useMailEnabled } from "@/hooks/use-mail-enabled";
import { errorMessage } from "@/lib/errors";
import { roleChoices, roleText } from "@/lib/roles";
import { scrollContentTo } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";
import { handOverInviteLink } from "./invite-link";
import { useNasConfigured } from "@/features/nas/use-nas-configured";
import { NasChoiceList, nasLabel, type NasChoice } from "./user-views";

export const newUserSteps = [
  { key: "profile", title: "基本資料", info: "建立後產生邀請連結；對方用它設定第一個登入方式。" },
  { key: "roles", title: "角色", info: "至少一個。之後可在帳號的「角色」調整。" },
  { key: "nas", title: "NAS 存取", info: "與 Keyway 角色分開；待啟用帳號先保留權限，啟用後開通。" },
  { key: "review", title: "確認", info: "建立後顯示邀請連結；可複製給對方，或直接寄到對方信箱。" },
] as const;
type StepKey = (typeof newUserSteps)[number]["key"];

/** The wizard's steps; 「NAS 存取」 only when the NAS connector is set up. */
export const wizardSteps = (nas: boolean) =>
  newUserSteps.filter((item) => nas || item.key !== "nas");

export const USERNAME = /^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Whether an account already uses this username or email, from the admin list's search: the
 * person learns it on the first step instead of after 建立.
 */
function useTaken(raw: string, field: "username" | "email", pattern: RegExp): boolean {
  const value = useDeferredValue(raw.trim().toLowerCase());
  const found = useQuery({
    queryKey: ["admin", "users", "taken", field, value],
    queryFn: async ({ signal }) =>
      (await getUsers(value, undefined, signal)).items.some(
        (user) => user[field].toLowerCase() === value,
      ),
    enabled: pattern.test(value),
    staleTime: 30_000,
  });
  return found.data === true && pattern.test(value);
}

const problem = (text: string) => <span className="text-destructive">{text}</span>;

/**
 * 新增帳號: four short steps, a review, then the new account's page.
 * Every step is grouped rows; 下一步 and 建立 sit on the title's line (SaveBar).
 */
export function NewUserView({ onCreated }: { onCreated: (user: AdminUser) => void }) {
  const reduced = useReducedMotion();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>(["member"]);
  const [nasTier, setNasTier] = useState<NasChoice>("NONE");
  const mail = useMailEnabled();
  const nas = useNasConfigured() === true;
  const steps = wizardSteps(nas);
  const [sendEmail, setSendEmail] = useState(true);
  const [stepKey, setStepKey] = useState<StepKey>("profile");
  // Only 「NAS 存取」 can drop out (NAS turned out not to be set up); the review follows it.
  const found = steps.findIndex((item) => item.key === stepKey);
  const step = found >= 0 ? found : steps.length - 1;
  const current = steps[step]!;
  const [direction, setDirection] = useState(1);
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const taken = {
    username: useTaken(username, "username", USERNAME),
    email: useTaken(email, "email", EMAIL),
  };
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStepKey(steps[next]!.key);
    setError("");
    scrollContentTo(0);
  };
  const usernameProblem =
    username && !USERNAME.test(username)
      ? "英文字母開頭，3–32 個字元"
      : taken.username
        ? "已有人使用"
        : "";
  const emailProblem =
    email && !EMAIL.test(email.trim()) ? "請輸入完整的 Email" : taken.email ? "已有帳號使用" : "";
  const blocked =
    current.key === "profile"
      ? !displayName.trim() ||
        !USERNAME.test(username) ||
        !EMAIL.test(email.trim()) ||
        taken.username ||
        taken.email
      : current.key === "roles"
        ? roles.length === 0
        : false;

  async function create() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const user = await reauth(
        () =>
          createUser({
            username: username.trim(),
            displayName: displayName.trim(),
            email: email.trim(),
            roles: roles.filter(isAssignedRole),
            nasTier: nas && nasTier !== "NONE" ? nasTier : null,
            sendEmail: mail && sendEmail,
          }),
        roles.includes("admin") ? "strong" : "general",
      );
      if (user.inviteLink?.emailed === "failed")
        toast.warning("邀請信沒有寄出，請複製連結給對方。");
      if (user.inviteLink) handOverInviteLink(user.id, user.inviteLink);
      else toast.warning("已建立，但沒有產生邀請連結。請在帳號頁建立。");
      onCreated(user);
    } catch (failure) {
      if (failure instanceof ReauthCancelled) return;
      if (failure instanceof ApiError && failure.code === "identity_exists") moveTo(0);
      setError(errorMessage(failure, "暫時無法建立帳號。"));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    if (step < steps.length - 1) moveTo(step + 1);
    else void create();
  }

  const at = (key: StepKey) => steps.findIndex((item) => item.key === key);
  return (
    <form onSubmit={submit} noValidate>
      <StepList steps={steps.map((item) => item.title)} current={step} onSelect={moveTo} />
      <StepHeading title={current.title} info={current.info} />
      {/* Steps only enter (docs/UI-PATTERNS.md §5): a fast 下一步 never leaves a blank. */}
      <m.div
        key={current.key}
        initial={reduced ? false : { opacity: 0, x: direction * 24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {current.key === "profile" && (
          <InsetGroup label="基本資料">
            <FieldRow id="new-user-name" label="顯示名稱">
              <input
                id="new-user-name"
                required
                maxLength={120}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="王小明"
                className={insetControl}
              />
            </FieldRow>
            <FieldRow
              id="new-user-username"
              label="使用者名稱"
              hint={usernameProblem ? problem(usernameProblem) : undefined}
            >
              <input
                id="new-user-username"
                required
                maxLength={32}
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={usernameProblem ? true : undefined}
                value={username}
                onChange={(event) => setUsername(event.target.value.trim())}
                placeholder="xiaoming"
                className={cn(insetControl, "font-mono")}
              />
            </FieldRow>
            <FieldRow
              id="new-user-email"
              label="Email"
              hint={emailProblem ? problem(emailProblem) : undefined}
            >
              <input
                id="new-user-email"
                required
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="off"
                maxLength={254}
                aria-invalid={emailProblem ? true : undefined}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@example.com"
                className={insetControl}
              />
            </FieldRow>
          </InsetGroup>
        )}
        {current.key === "roles" && (
          <InsetGroup label="角色" footnote={roles.length === 0 ? "至少選一個。" : undefined}>
            <CheckRows options={roleChoices} value={roles} onChange={setRoles} />
          </InsetGroup>
        )}
        {current.key === "nas" && (
          <InsetGroup label="NAS 存取">
            <NasChoiceList value={nasTier} onChange={setNasTier} />
          </InsetGroup>
        )}
        {current.key === "review" && (
          <InsetGroup label="確認">
            {(
              [
                ["顯示名稱", displayName.trim(), "profile"],
                ["使用者名稱", `@${username}`, "profile"],
                ["Email", email.trim(), "profile"],
                ["角色", roleText(roles), "roles"],
                ...(nas
                  ? ([["NAS 存取", nasLabel(nasTier === "NONE" ? null : nasTier), "nas"]] as const)
                  : []),
              ] as const
            ).map(([name, value, key]) => (
              <Row key={name} label={name} value={value} chevron onClick={() => moveTo(at(key))} />
            ))}
          </InsetGroup>
        )}
        {current.key === "review" && mail && (
          <InsetGroup>
            <ToggleRow
              label="寄邀請信"
              detail={EMAIL.test(email.trim()) ? email.trim() : undefined}
              checked={sendEmail}
              onChange={setSendEmail}
            />
          </InsetGroup>
        )}
      </m.div>
      <SaveBar
        label={step < steps.length - 1 ? "下一步" : "建立"}
        busy={busy}
        disabled={blocked}
        error={error}
        // Step one's way out is the nav bar's ‹ 成員.
        secondary={step > 0 ? { label: "上一步", onClick: () => moveTo(step - 1) } : undefined}
      />
    </form>
  );
}

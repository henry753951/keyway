import { Mail } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { jsonBody, request } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { NavButton, Notice } from "@/components/page-layout";
import { Input } from "@/components/ui/input";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useMailEnabled } from "@/hooks/use-mail-enabled";
import { errorMessage } from "@/lib/errors";

export const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/**
 * An account's Email, set by an administrator: a contact, an SSO claim and, when the server
 * sends mail, where sign-in codes and mailed invite links go. A new address is unverified until
 * the person signs in with a code or accepts a mailed invite; the old address is told. `header` draws the page's nav bar with the submit.
 */
export function UserEmailSection({
  user,
  header,
  onChanged,
}: {
  user: AdminUser;
  header: (submit: ReactNode) => ReactNode;
  onChanged?: () => void;
}) {
  const formId = useId();
  const reauth = useReauth();
  const mail = useMailEnabled();
  const [value, setValue] = useState(user.email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = value.trim().toLowerCase();
  const disabled = !looksLikeEmail(next) || next === user.email;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      await reauth(() =>
        request(
          `/admin/users/${encodeURIComponent(user.id)}/email`,
          jsonBody("PUT", { email: next, expected: user.email }),
        ),
      );
      toast.success(mail ? "已更新 Email，並通知原地址" : "已更新 Email");
      onChanged?.();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法更新 Email，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {header(
        <NavButton type="submit" form={formId} busy={busy} disabled={disabled}>
          儲存
        </NavButton>,
      )}
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      <InsetGroup caption="目前">
        <Row
          icon={Mail}
          label={<span className="wrap-anywhere">{user.email}</span>}
          {...(user.emailVerified === undefined
            ? {}
            : {
                value: user.emailVerified ? "已驗證" : "未驗證",
                tone: user.emailVerified ? ("default" as const) : ("warn" as const),
              })}
        />
      </InsetGroup>
      <form id={formId} onSubmit={(event) => void submit(event)}>
        <InsetGroup
          caption="新的 Email"
          footnote={mail ? "會通知原地址，新地址需要重新驗證。" : "新地址需要重新驗證。"}
          info="應用透過 SSO 讀到的 Email 會跟著更新，並標示為未驗證，直到對方用驗證碼登入或接受寄出的邀請連結。寄到原地址、還沒用過的邀請連結會失效。"
        >
          <FieldRow id="admin-new-email" label="Email">
            <Input
              id="admin-new-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              required
              maxLength={254}
              disabled={busy}
              placeholder="name@example.com"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setError("");
              }}
              className={insetControl}
            />
          </FieldRow>
        </InsetGroup>
      </form>
    </>
  );
}

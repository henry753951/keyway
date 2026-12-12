import { useDelayedPending } from "@/ui/loading";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { EditSheet } from "@/ui/edit-sheet";
import { FieldRow, insetControl, Section } from "@/ui/list";
import { Input } from "@/ui/input";
import { OtpInput } from "@/features/auth/components/otp-input";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";
import { getMyPendingEmail, startMyEmailChange, verifyMyEmailChange } from "./client";

type Step = { name: "address" } | { name: "code"; email: string };

const messages: Record<string, string> = {
  delivery_failed: "信件暫時寄不出去，請確認地址或稍後再試。",
  email_not_configured: "伺服器尚未設定寄信服務，請聯絡管理員。",
  email_in_use: "這個 Email 已被使用，請改用其他地址。",
  email_unchanged: "請輸入與目前不同的 Email。",
  invalid_code: "驗證碼不正確或已失效，請再試一次或重新寄送。",
  concurrent_change: "帳號資料已更新，請重新載入後再試。",
};
const describe = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.code && messages[error.code]
    ? messages[error.code]!
    : errorMessage(error, fallback);
export const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/**
 * 我的帳號 › Email: re-verify, type the new address, then the code mailed there. Nothing
 * changes until the code is right; the previous address is then told.
 */
export function EmailEditor({
  open,
  email,
  onClose,
  onChanged,
}: {
  open: boolean;
  email: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const reauth = useReauth();
  const [step, setStep] = useState<Step>({ name: "address" });
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // send() and verify() refuse a second request at once; fields grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  const [error, setError] = useState("");

  const edited = useRef(false);
  const [saved, setSaved] = useState(false);
  const [previousOpen, setPreviousOpen] = useState(open);
  if (open !== previousOpen) {
    setPreviousOpen(open);
    if (open) {
      setSaved(false);
      setStep({ name: "address" });
      setValue("");
      setCode("");
      setError("");
    }
  }

  // Reopening within ten minutes resumes the code step of this session's request.
  useEffect(() => {
    if (!open) return;
    edited.current = false;
    const controller = new AbortController();
    getMyPendingEmail(controller.signal)
      .then((pending) => {
        if (!controller.signal.aborted && !edited.current && pending)
          setStep({ name: "code", email: pending.email });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [open]);

  // Keyboard and screen-reader users land in the code field when it appears.
  useEffect(() => {
    if (!open || step.name !== "code") return;
    const frame = requestAnimationFrame(() =>
      document.getElementById("account-email-code")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [open, step.name]);

  async function send(address: string) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      edited.current = true;
      const started = await reauth(() => startMyEmailChange(address), "strong");
      setCode("");
      setStep({ name: "code", email: started.email });
      return true;
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(describe(failure, "暫時無法寄出驗證碼。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!saved) {
        const changed = await verifyMyEmailChange(code);
        setSaved(true);
        setCode("");
        toast.success(`Email 已改為 ${changed}`, { description: "其他裝置已登出。" });
      }
      try {
        await onChanged();
        onClose();
      } catch {
        setError("Email 已變更，但帳號資料尚未更新。請重試。");
      }
    } catch (failure) {
      setCode("");
      setError(describe(failure, "暫時無法變更 Email。"));
      if (failure instanceof ApiError && failure.code === "email_in_use")
        setStep({ name: "address" });
    } finally {
      setBusy(false);
    }
  }

  if (saved)
    return (
      <EditSheet
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title="Email 已變更"
        submitLabel="重新整理"
        busy={busy}
        error={error}
        onSubmit={() => void verify()}
      >
        <p>重新整理帳號資料後即可查看新地址。</p>
      </EditSheet>
    );
  const next = value.trim().toLowerCase();
  const addressReady = looksLikeEmail(next) && next !== email.toLowerCase();
  return (
    <EditSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Email"
      info="登入驗證碼與通知都會寄到這個地址。變更需要先確認是你本人，再輸入寄到新地址的驗證碼；完成後其他裝置會登出，並嘗試通知已驗證的原地址。"
      description={
        step.name === "address" ? (
          <>
            目前是 <span className="text-foreground">{email}</span>
          </>
        ) : (
          <>
            驗證碼已寄到 <span className="text-foreground">{step.email}</span>，10 分鐘內有效。
          </>
        )
      }
      submitLabel={step.name === "address" ? "寄送驗證碼" : "確認變更"}
      busy={busy}
      disabled={step.name === "address" ? !addressReady : code.length !== 8}
      error={error}
      onSubmit={() => void (step.name === "address" ? send(next) : verify())}
    >
      {step.name === "address" ? (
        <Section label="新的 Email">
          <FieldRow id="account-new-email" label="新的 Email">
            <Input
              id="account-new-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="off"
              spellCheck={false}
              required
              maxLength={254}
              disabled={slow}
              readOnly={busy}
              value={value}
              onChange={(event) => {
                edited.current = true;
                setValue(event.target.value);
                setError("");
              }}
              className={insetControl}
            />
          </FieldRow>
        </Section>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          <label htmlFor="account-email-code" className="sr-only">
            8 位數驗證碼
          </label>
          <OtpInput
            id="account-email-code"
            value={code}
            onChange={(next) => {
              setCode(next);
              setError("");
            }}
            disabled={slow}
            invalid={Boolean(error)}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <button
              type="button"
              disabled={slow}
              onClick={() =>
                void send(step.email).then((sent) => sent && toast.success("已重新寄出驗證碼。"))
              }
              className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
            >
              重新寄送
            </button>
            <button
              type="button"
              disabled={slow}
              onClick={() => {
                if (busy) return;
                setValue(step.email);
                setError("");
                setStep({ name: "address" });
              }}
              className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
            >
              改用其他地址
            </button>
          </div>
        </div>
      )}
    </EditSheet>
  );
}

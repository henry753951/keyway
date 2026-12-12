import { rewriteUrl } from "@/lib/navigation/history";
import { Loader2 } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import type { Me, ProviderKey } from "@/api/contract";
import { BrandMark } from "@/app/components/brand-mark";
import { PasskeyIcon } from "@/components/passkey-icon";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { ProviderButtons } from "../components/login-actions";
import { LoginBackdrop } from "../components/login-backdrop";
import { SignInCeremony } from "../components/sign-in-ceremony";
import {
  acceptWithPasskey,
  acceptWithProvider,
  getInvitation,
  type Invitation,
} from "../lib/invite";
import { passkeyError } from "../lib/passkeys";

const ease = [0.16, 1, 0.3, 1] as const;

const returnedErrors: Record<string, string> = {
  invalid: "連結無效或已過期，請向管理員索取新的邀請連結。",
  provider: "無法完成 GitHub / Discord 驗證，請再試一次或改用 Passkey。",
  rate_limited: "嘗試次數過多，請稍後再試。",
};

/** Why the last GitHub / Discord round trip came back here, taken once from the URL. */
function takeReturnedError(): string | null {
  const url = new URL(window.location.href);
  const code = url.searchParams.get("error");
  if (!code) return null;
  url.searchParams.delete("error");
  rewriteUrl(url.pathname + url.search + url.hash);
  return returnedErrors[code] ?? "這次設定沒有完成，請再試一次。";
}
const dateTime = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" });

/**
 * `/invite/<token>`: an administrator's one-time invitation. The invited person picks their
 * first sign-in method (a new Passkey, or GitHub / Discord); that activates the account and
 * signs them in.
 */
export function InvitePage({
  token,
  onAuthenticated: complete,
}: {
  token: string;
  onAuthenticated: (me: Me) => void;
}) {
  const [invitation, setInvitation] = useState<Invitation | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"passkey" | ProviderKey | null>(null);
  const [error, setError] = useState<string | null>(() => takeReturnedError());
  const [welcome, setWelcome] = useState<Me | null>(null);
  const reduced = useReducedMotion() ?? false;

  useEffect(() => {
    const controller = new AbortController();
    getInvitation(token, controller.signal)
      .then(setInvitation)
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setLoadError(errorMessage(failure, "暫時無法讀取邀請，請稍後再試。"));
      });
    return () => controller.abort();
  }, [token]);

  async function passkey() {
    setBusy("passkey");
    setError(null);
    try {
      setWelcome(await acceptWithPasskey(token));
    } catch (failure) {
      setError(passkeyError(failure));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="relative isolate flex min-h-dvh flex-col">
      <LoginBackdrop />
      <SignInCeremony
        phase={welcome ? "welcome" : busy === "passkey" ? "verifying" : null}
        name={welcome?.displayName}
        leaving="正在開啟 Keyway…"
        onDone={() => welcome && complete(welcome)}
      />
      <m.main
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease }}
        className="flex flex-1 px-5 py-10 sm:px-10"
      >
        <div className="m-auto w-full max-w-[360px]">
          <BrandMark className="size-12" />
          {invitation === undefined && !loadError ? (
            <output className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              正在讀取邀請…
            </output>
          ) : loadError ? (
            <>
              <h1 className="mt-6 text-[28px] leading-tight font-bold tracking-tight">
                無法讀取邀請
              </h1>
              <p role="alert" className="mt-2 text-sm text-muted-foreground">
                {loadError}
              </p>
            </>
          ) : invitation === null ? (
            <>
              <h1 className="mt-6 text-[28px] leading-tight font-bold tracking-tight">
                連結無效或已過期
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">請向管理員索取新的邀請連結。</p>
              <a
                href="/"
                className="mt-6 inline-block text-sm font-medium text-link underline-offset-4 hover:underline"
              >
                前往登入
              </a>
            </>
          ) : (
            invitation && (
              <>
                <h1 className="mt-6 text-[28px] leading-tight font-bold tracking-tight">
                  {invitation.purpose === "RECOVERY"
                    ? "新增登入方式"
                    : `歡迎，${invitation.displayName}`}
                </h1>
                <p className="mt-2 text-sm text-muted-foreground">
                  帳號 @{invitation.username} · 連結於{" "}
                  {dateTime.format(new Date(invitation.expiresAt))} 失效
                </p>
                <Button
                  type="button"
                  onClick={() => void passkey()}
                  disabled={busy !== null}
                  className="mt-8 h-12 w-full rounded-2xl text-[15px] transition-[background-color,scale] active:scale-[0.985]"
                >
                  <PasskeyIcon className="size-[18px]" />
                  建立 Passkey
                </Button>
                {invitation.providers.length > 0 && (
                  <ProviderButtons
                    providers={invitation.providers}
                    leaving={busy === "passkey" ? null : busy}
                    disabled={busy !== null}
                    onChoose={(provider) => {
                      setBusy(provider);
                      acceptWithProvider(token, provider);
                    }}
                  />
                )}
                {error && (
                  <p role="alert" className="mt-4 text-sm text-destructive">
                    {error}
                  </p>
                )}
                <p className="mt-8 text-xs text-muted-foreground">
                  之後用這個方式登入；可在「帳號安全」再新增其他方式。
                </p>
              </>
            )
          )}
        </div>
      </m.main>
    </div>
  );
}

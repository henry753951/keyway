import { Ceremony, passkeyWaiting } from "@/ui/full-screen";
import { PasskeyIcon } from "@/ui/passkey-icon";
import { useState } from "react";
import { toast } from "sonner";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";
import { AuthenticatorPage } from "./authenticator-page";

type Step = "choose" | "waiting" | "done" | "authenticator";

/**
 * After an administrator reset this account's MFA, the session is recovery-only until
 * a new strong factor is set up: Passkey first, the authenticator second (Passkey-first, as
 * everywhere). Keyway clears the reset when either is saved; the session stays restricted, so
 * the screen ends by signing in again.
 */
export function RecoveryScreen({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const [step, setStep] = useState<Step>("choose");
  const [problem, setProblem] = useState<string | null>(null);
  const reauth = useReauth();

  function signOut() {
    void onSignOut().catch((failure: unknown) =>
      toast.error(errorMessage(failure, "登出失敗，請稍後重試。")),
    );
  }

  function addPasskey() {
    if (step === "waiting") return;
    setProblem(null);
    setStep("waiting");
    // No await before registerPasskey's own request: the browser's sheet opens from this click.
    void reauth(registerPasskey).then(
      () => setStep("done"),
      (failure: unknown) => {
        setStep("choose");
        if (!(failure instanceof ReauthCancelled)) setProblem(passkeyError(failure));
      },
    );
  }

  if (step === "authenticator")
    return (
      <div className="grid min-h-dvh place-items-center px-6">
        <div className="w-full max-w-xl py-8">
          <AuthenticatorPage
            recovery
            startSetup
            onCancelSetup={() => setStep("choose")}
            onRecovered={onSignOut}
          />
        </div>
      </div>
    );

  return (
    <Ceremony
      phase={step === "choose" ? "idle" : step}
      eyebrow="帳號安全"
      hero={<Hero />}
      title="重新設定登入方式"
      lead="管理員重設了你的驗證方式。"
      problem={problem ?? undefined}
      action={{ label: "新增 Passkey", icon: <PasskeyIcon />, onClick: addPasskey }}
      quiet={[{ label: "改用驗證器", onClick: () => setStep("authenticator") }]}
      exit={signOut}
      closeLabel="登出"
      waiting={passkeyWaiting(false)}
      done={{
        title: "已新增 Passkey",
        line: "用這把 Passkey 再登入一次。",
        label: "重新登入",
        onDone: signOut,
      }}
    />
  );
}

function Hero() {
  return (
    <span className="mx-auto grid size-20 place-items-center rounded-full bg-accent text-accent-foreground">
      <PasskeyIcon className="size-9" aria-hidden />
    </span>
  );
}

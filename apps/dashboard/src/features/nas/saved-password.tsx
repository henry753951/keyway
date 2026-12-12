import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { createChallengeCache } from "@/features/auth/lib/passkey-challenge";
import { getRevealOptions } from "./client";
import { CopyButton } from "./copy-button";
import { revealPassword, VaultError, vaultMessages } from "./vault";

const VISIBLE_MS = 60_000;

/**
 * The current SMB password, shown only after a Passkey opens its encrypted copy here. It
 * hides itself after a minute, when the tab is hidden and when the page is left.
 */
export function SavedPassword({ userId, setAt }: { userId: string; setAt: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  // Fetched when the pointer or focus reaches the button, not on a timer: every reveal
  // challenge counts toward the hourly limit. The click then starts the Passkey request
  // synchronously, as WebKit requires.
  const [challenge] = useState(() => createChallengeCache(getRevealOptions));
  const getReady = () => void challenge.prime();

  useEffect(() => {
    if (shown === null) return;
    const timer = setTimeout(() => setShown(null), VISIBLE_MS);
    const hide = () => document.visibilityState === "hidden" && setShown(null);
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [shown]);

  async function reveal() {
    // Taken before anything is awaited, so the Passkey request starts within the click.
    const pending = revealPassword(userId, challenge.take());
    setBusy(true);
    setProblem("");
    try {
      setShown(await pending);
    } catch (error) {
      const message =
        error instanceof VaultError ? vaultMessages[error.problem] : vaultMessages.failed;
      if (!(error instanceof VaultError && error.problem === "cancelled")) setProblem(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="px-4 py-2.5">
      <div className="flex min-h-9 items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] text-muted-foreground">SMB 密碼</span>
          {shown === null ? (
            <span className="block text-[13px] text-muted-foreground">
              設定於 {new Date(setAt).toLocaleDateString()}
            </span>
          ) : (
            <code className="block font-mono text-[14px] break-all select-all">{shown}</code>
          )}
        </span>
        {shown !== null && <CopyButton value={shown} label="SMB 密碼" />}
        <button
          type="button"
          onClick={() => (shown === null ? void reveal() : setShown(null))}
          onPointerEnter={shown === null ? getReady : undefined}
          onPointerDown={shown === null ? getReady : undefined}
          onFocus={shown === null ? getReady : undefined}
          disabled={busy}
          aria-label={shown === null ? "用 Passkey 顯示密碼" : "隱藏密碼"}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-primary hover:bg-muted disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : shown === null ? (
            <Eye className="size-4" aria-hidden />
          ) : (
            <EyeOff className="size-4" aria-hidden />
          )}
          {shown === null ? "顯示" : "隱藏"}
        </button>
      </div>
      <p aria-live="polite" className="text-[13px] text-muted-foreground empty:hidden">
        {problem || (shown !== null ? "一分鐘後自動隱藏。" : "")}
      </p>
    </div>
  );
}

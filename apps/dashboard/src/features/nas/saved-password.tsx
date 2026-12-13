import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { ActionRow, CopyRow, RowButton, ValueRow } from "@/ui/list";
import { createChallengeCache } from "@/features/auth/lib/passkey-challenge";
import { getRevealOptions } from "./client";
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
    if (busy) return;
    // Taken before anything is awaited, so the Passkey request starts within the click.
    const pending = revealPassword(userId, challenge.take());
    setBusy(true);
    setProblem("");
    try {
      const value = await pending;
      if (document.visibilityState !== "hidden") setShown(value);
    } catch (error) {
      const message =
        error instanceof VaultError ? vaultMessages[error.problem] : vaultMessages.failed;
      if (!(error instanceof VaultError && error.problem === "cancelled")) setProblem(message);
    } finally {
      setBusy(false);
    }
  }

  if (shown !== null)
    return (
      <>
        <CopyRow label="SMB 密碼" value={shown} detail="一分鐘後自動隱藏。" />
        <ActionRow icon={EyeOff} label="隱藏密碼" onClick={() => setShown(null)} />
      </>
    );
  return (
    <ValueRow
      label="SMB 密碼"
      detail={
        <span aria-live="polite">
          {problem || `設定於 ${new Date(setAt).toLocaleDateString()}`}
        </span>
      }
      trailing={
        // Priming on pointer or focus, so the click can start the Passkey request at once.
        <span onPointerEnter={getReady} onPointerDown={getReady} onFocus={getReady}>
          <RowButton busy={busy} label="用 Passkey 顯示密碼" onClick={() => void reveal()}>
            {!busy && <Eye className="size-4" aria-hidden />}
            顯示
          </RowButton>
        </span>
      }
    />
  );
}

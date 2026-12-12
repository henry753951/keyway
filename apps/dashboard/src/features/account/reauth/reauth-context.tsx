import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError } from "@/api/client";
import type { ReauthMode } from "./reauth-methods";

// The dialog (Passkey, authenticator and password steps) loads the first time it is needed.
const ReauthDialog = lazy(() =>
  import("./reauth-dialog").then((module) => ({ default: module.ReauthDialog })),
);

/** The person closed the re-verification or it failed; the original action did not run. */
export class ReauthCancelled extends Error {
  constructor() {
    super("Re-verification cancelled");
  }
}

export function isRecentLoginRequired(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 403 && error.code === "recent_login_required"
  );
}

type Guard = <T>(action: () => Promise<T>, mode?: ReauthMode) => Promise<T>;

/**
 * Runs the action; only when the server asks for a recent verification, asks for one and runs
 * the action exactly once more. A refused or failed verification never runs it again.
 */
export async function withReauth<T>(
  action: () => Promise<T>,
  ask: (mode: ReauthMode) => Promise<boolean>,
  mode: ReauthMode = "general",
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 403 &&
      error.code === "strong_factor_required"
    ) {
      mode = "strong";
    } else if (!isRecentLoginRequired(error)) throw error;
  }
  if (!(await ask(mode))) throw new ReauthCancelled();
  return action();
}
const ReauthContext = createContext<Guard | null>(null);

/**
 * Lets sensitive account actions ask for re-verification instead of failing. The action runs
 * once; if the server requires recent or strong verification, the dialog checks the same
 * account and the action runs one more time. Cancelling, failing or a different account means
 * the action is not retried. Concurrent requests can share a sufficiently strong dialog.
 */
export function ReauthProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [resolver, setResolver] = useState<((ok: boolean) => void) | null>(null);
  // Mounted from the first request on, so closing keeps its exit animation.
  const [needed, setNeeded] = useState(false);
  if (resolver !== null && !needed) setNeeded(true);
  const [mode, setMode] = useState<ReauthMode>("general");
  const asking = useRef<{ mode: ReauthMode; result: Promise<boolean> } | null>(null);

  const ask = useCallback(function request(next: ReauthMode): Promise<boolean> {
    const pending = asking.current;
    if (pending) {
      if (next === "strong" && pending.mode === "general") {
        // An email or recovery code in the open sheet cannot satisfy a stronger request.
        return pending.result.then((ok) => (ok ? request("strong") : false));
      }
      return pending.result;
    }
    setMode(next);
    const result = new Promise<boolean>((resolve) => setResolver(() => resolve)).finally(() => {
      asking.current = null;
    });
    asking.current = { mode: next, result };
    return result;
  }, []);

  const guard = useCallback<Guard>((action, required) => withReauth(action, ask, required), [ask]);

  return (
    <ReauthContext.Provider value={guard}>
      {children}
      {needed && (
        <Suspense fallback={null}>
          <ReauthDialog
            key={mode}
            mode={mode}
            open={resolver !== null}
            userId={userId}
            onDone={(ok) => {
              resolver?.(ok);
              setResolver(null);
            }}
          />
        </Suspense>
      )}
    </ReauthContext.Provider>
  );
}

/** Wraps an action that may need a recent verification; see ReauthProvider. */
export function useReauth(): Guard {
  const guard = useContext(ReauthContext);
  if (!guard) throw new Error("useReauth must be used inside ReauthProvider");
  return guard;
}

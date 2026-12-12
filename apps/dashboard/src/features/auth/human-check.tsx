import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * The one human check of a sign-in start (Cloudflare Turnstile): the email step. Nothing else
 * asks for it.
 *
 * - The server says whether a check is needed (`siteKey` from `GET /auth/email`): not when
 *   Turnstile is off, on a trusted network, or in a browser that signed in before. Without a
 *   site key no script is loaded.
 * - It runs invisibly and starts when the email field gets focus (`prepare`), so pressing the
 *   send button usually waits on nothing.
 * - Only when Cloudflare wants a click does `HumanCheckDialog` open: a centred dialog with a
 *   fresh widget (an iframe cannot move without reloading). It closes by itself when it passes
 *   and the same submit goes on. 取消 ends the wait and keeps what was typed.
 * - Each token is used once, in `X-Keyway-Challenge`; the server checks it bound to the action.
 */

export const CHALLENGE_HEADER = "X-Keyway-Challenge";
type HumanCheckAction = "sign_in" | "guest_sign_in";

type Turnstile = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  execute(widget: string): void;
  reset(widget: string): void;
  remove(widget: string): void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile"));
    script.onerror = () => {
      loading = null;
      reject(new Error("turnstile"));
    };
    document.head.append(script);
  });
  return loading;
}

/** A background check that hears nothing in this long opens the dialog. */
const BACKGROUND_TIMEOUT_MS = 20_000;
/** Tokens last 300 s; one older than this is not used. */
const TOKEN_FRESH_MS = 270_000;
/** After a check passes the server skips it for 10 minutes (a resend); a bit less here. */
const PASSED_MS = 540_000;

const theme = () => (document.documentElement.classList.contains("dark") ? "dark" : "light");

type Waiter = (headers: Record<string, string> | null) => void;

/** `siteKey`: the server's answer; null means no check (and no script). */
export function useHumanCheck(siteKey: string | null, action: HumanCheckAction = "sign_in") {
  const [dialog, setDialog] = useState<"closed" | "open" | "failed">("closed");
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);

  const background = useRef<{ api: Turnstile; id: string } | null>(null);
  const running = useRef(false);
  const token = useRef<{ value: string; at: number } | null>(null);
  const waiters = useRef<Waiter[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const handedAt = useRef(0);

  /** Hands a token (or "go on without one") to whoever waits; otherwise keeps it for later. */
  const deliver = useCallback((value: string | null) => {
    window.clearTimeout(timer.current);
    running.current = false;
    const waiting = waiters.current;
    waiters.current = [];
    if (!waiting.length) {
      if (value) token.current = { value, at: Date.now() };
      return;
    }
    const [first, ...rest] = waiting;
    if (value) handedAt.current = Date.now();
    first!(value ? { [CHALLENGE_HEADER]: value } : {});
    // A token is single-use: anyone else waiting gets none (the server then asks again).
    for (const waiter of rest) waiter({});
  }, []);

  // The invisible widget, in a host outside React's tree so re-renders never touch its iframe.
  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "position:fixed;left:-10000px;top:0;width:300px;height:65px;";
    document.body.append(host);
    loadTurnstile()
      .then((api) => {
        if (cancelled) return;
        const id = api.render(host, {
          sitekey: siteKey,
          action,
          appearance: "interaction-only",
          execution: "execute",
          language: "zh-tw",
          theme: theme(),
          callback: (value: string) => deliver(value),
          // Cloudflare wants a click: do it in the dialog instead (this one is offscreen).
          "before-interactive-callback": () => {
            window.clearTimeout(timer.current);
            if (waiters.current.length) setDialog("open");
            else running.current = false;
          },
          "error-callback": () => {
            running.current = false;
            if (waiters.current.length) setDialog("open");
            return true;
          },
          "timeout-callback": () => {
            running.current = false;
            if (waiters.current.length) setDialog("open");
          },
        });
        background.current = { api, id };
      })
      .catch(() => deliver(null));
    return () => {
      cancelled = true;
      if (background.current) background.current.api.remove(background.current.id);
      background.current = null;
      host.remove();
    };
  }, [siteKey, action, deliver]);

  const run = useCallback(() => {
    const widget = background.current;
    if (!widget || running.current) return;
    running.current = true;
    widget.api.reset(widget.id);
    widget.api.execute(widget.id);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      running.current = false;
      if (waiters.current.length) setDialog("open");
    }, BACKGROUND_TIMEOUT_MS);
  }, []);

  /** Starts the check early (the email field got focus); harmless when none is needed. */
  const prepare = useCallback(() => {
    if (!siteKey || token.current || running.current) return;
    if (Date.now() - handedAt.current < PASSED_MS) return;
    run();
  }, [siteKey, run]);

  /**
   * Headers for the start request: a fresh token, `{}` when no check is needed (or Turnstile
   * could not load; the server then decides), or null when the person pressed 取消.
   */
  const headers = useCallback((): Promise<Record<string, string> | null> => {
    if (!siteKey) return Promise.resolve({});
    // The last check still covers this (a resend).
    if (Date.now() - handedAt.current < PASSED_MS) return Promise.resolve({});
    const kept = token.current;
    token.current = null;
    if (kept && Date.now() - kept.at < TOKEN_FRESH_MS) {
      handedAt.current = Date.now();
      return Promise.resolve({ [CHALLENGE_HEADER]: kept.value });
    }
    if (!background.current) {
      // The script is still loading or blocked: wait for it briefly, then go on without.
      return loadTurnstile()
        .then(
          () =>
            new Promise<Record<string, string> | null>((resolve) => {
              waiters.current.push(resolve);
              window.setTimeout(() => (background.current ? run() : deliver(null)), 0);
            }),
        )
        .catch(() => ({}));
    }
    return new Promise((resolve) => {
      waiters.current.push(resolve);
      run();
    });
  }, [siteKey, run, deliver]);

  // The dialog's own widget: rendered when its slot appears, visible, run at once.
  useEffect(() => {
    if (!siteKey || !slot || dialog !== "open") return;
    let id: string | null = null;
    let api: Turnstile | null = null;
    loadTurnstile()
      .then((loaded) => {
        api = loaded;
        id = loaded.render(slot, {
          sitekey: siteKey,
          action,
          appearance: "always",
          language: "zh-tw",
          theme: theme(),
          callback: (value: string) => {
            deliver(value);
            setDialog("closed");
          },
          "error-callback": () => {
            setDialog("failed");
            return true;
          },
          "timeout-callback": () => setDialog("failed"),
          "expired-callback": () => setDialog("failed"),
        });
      })
      .catch(() => setDialog("failed"));
    return () => {
      if (api && id) api.remove(id);
    };
  }, [siteKey, action, slot, dialog, deliver]);

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    running.current = false;
    const waiting = waiters.current;
    waiters.current = [];
    for (const waiter of waiting) waiter(null);
    setDialog("closed");
  }, []);

  /** The server answered `challenge_required`: the next request checks again. */
  const forget = useCallback(() => {
    handedAt.current = 0;
    token.current = null;
  }, []);

  return {
    /** Whether this page needs a check at all (the server's answer). */
    active: siteKey !== null,
    prepare,
    headers,
    forget,
    dialog: {
      open: dialog !== "closed",
      failed: dialog === "failed",
      slot: setSlot,
      onRetry: () => setDialog("open"),
      onCancel: cancel,
    },
  };
}

/** Shown only while Cloudflare wants a click; a centred dialog on every screen size. */
export function HumanCheckDialog({
  open,
  failed,
  slot,
  onRetry,
  onCancel,
}: ReturnType<typeof useHumanCheck>["dialog"]) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        surface="adaptive"
        showCloseButton={false}
        className="dialog-centered max-w-[22rem] justify-items-center text-center"
      >
        <DialogTitle className="text-[19px] font-semibold">確認是你本人</DialogTitle>
        <DialogDescription className="sr-only">完成下方的驗證後就會繼續。</DialogDescription>
        {failed ? (
          <p role="alert" className="text-sm text-destructive">
            沒有完成驗證。
          </p>
        ) : (
          // Turnstile's frame is 300×65; the spinner holds the place until it appears.
          <div className="relative grid min-h-[65px] w-[300px] max-w-full place-items-center">
            <Loader2
              aria-hidden
              className="absolute size-5 animate-spin text-muted-foreground motion-reduce:animate-none"
            />
            <div ref={slot} className="relative" />
          </div>
        )}
        <div className="flex w-full justify-center gap-2">
          <Button
            type="button"
            variant="ghost"
            className="h-11 min-w-24 rounded-full"
            onClick={onCancel}
          >
            取消
          </Button>
          {failed && (
            <Button type="button" className="h-11 min-w-28 rounded-full" onClick={onRetry}>
              再試一次
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What a person reads when the check did not pass on the server. */
export const CHALLENGE_FAILED = "無法完成安全檢查。請重新整理頁面，或換個網路再試。";

/** "N 分鐘" or "N 秒" from a Retry-After in seconds. */
export function waitText(seconds: number): string {
  if (seconds >= 3600) return `${Math.ceil(seconds / 3600)} 小時`;
  if (seconds >= 60) return `${Math.ceil(seconds / 60)} 分鐘`;
  return `${Math.max(1, Math.ceil(seconds))} 秒`;
}

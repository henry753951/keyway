import type { RequestState, Started } from "../device-approval/api";

/**
 * The member sign-in after the email step, as states. The code field only exists once a code
 * was mailed: the email step leads to a choice (寄送驗證碼, or 用其他裝置核准 per the device
 * approval design), and each screen looks the same for every identity, so none says whether
 * the account exists.
 */
export type SignInStep =
  | { name: "identity" }
  /** 寄送驗證碼 or 用其他裝置核准, after the one human check. */
  | { name: "choose"; request: Started }
  /** The number to tap on another device, or how that request ended. */
  | { name: "device"; request: Started; state: RequestState }
  /** The code field; `resendAt` is when 重新寄送 opens again. */
  | { name: "code"; request: Started; resendAt: number }
  /** The authenticator after a first factor. */
  | { name: "mfa" };

export type SignInEvent =
  /** The email step passed (a request for any identity). */
  | { type: "started"; request: Started }
  /** 用其他裝置核准 was pressed. */
  | { type: "asked"; expiresAt: string }
  /** The waiting device heard how the request ended. */
  | { type: "answered"; state: RequestState }
  /** A code was mailed (寄送驗證碼, 改用驗證碼 or 重新寄送) at `at`. */
  | { type: "mailed"; at: number }
  /** 返回 or 使用其他帳號: back to the email, nothing kept. */
  | { type: "restart" }
  | { type: "second-step" };

/** The server's own cooldown per account (email-code.ts); the button waits as long. */
export const RESEND_MS = 60_000;

export function signInFlow(step: SignInStep, event: SignInEvent): SignInStep {
  switch (event.type) {
    case "started":
      return step.name === "identity" ? { name: "choose", request: event.request } : step;
    case "asked":
      return step.name === "choose"
        ? {
            name: "device",
            request: { ...step.request, expiresAt: event.expiresAt },
            state: "pending",
          }
        : step;
    case "answered":
      return step.name === "device" ? { ...step, state: event.state } : step;
    case "mailed":
      if (step.name === "choose" || step.name === "device" || step.name === "code")
        return { name: "code", request: step.request, resendAt: event.at + RESEND_MS };
      return step;
    case "restart":
      return { name: "identity" };
    case "second-step":
      return { name: "mfa" };
  }
}

/** How far a step is from the email, so the screens slide in the direction of travel. */
export const stepDepth: Record<SignInStep["name"], number> = {
  identity: 0,
  choose: 1,
  device: 2,
  code: 2,
  mfa: 3,
};

/** Whole seconds until `until` (0 when it has passed), for a cooldown label. */
export const secondsLeft = (until: number, now: number) =>
  Math.max(0, Math.ceil((until - now) / 1000));

/** Why an asked request ended, as the waiting screen's title; null while it is open. */
export function endedTitle(state: RequestState): string | null {
  switch (state) {
    case "pending":
    case "approved":
      return null;
    case "denied":
      return "這次登入沒有被核准";
    case "mismatch":
      return "數字不符，已取消";
    case "expired":
      return "請求已逾時";
    case "cancelled":
      return "請求已取消";
  }
}

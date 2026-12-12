/** Cloudflare Turnstile, checked on the server: https://developers.cloudflare.com/turnstile/ */

/**
 * What a challenge is for; the widget is rendered with the same action and siteverify checks
 * it. Only the step where someone types an email or username and asks for a sign-in code.
 * One check covers what follows from that step (a resend) for 10 minutes.
 */
export const TURNSTILE_ACTIONS = ["sign_in", "guest_sign_in"] as const;
export type TurnstileAction = (typeof TURNSTILE_ACTIONS)[number];

/** ok; invalid (missing, expired, reused or for another action); unavailable (Cloudflare down). */
export type VerifyResult = "ok" | "invalid" | "unavailable";
export type Verify = (input: {
  secret: string;
  token: string;
  ip: string | null;
  action: TurnstileAction;
}) => Promise<VerifyResult>;

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const siteverify: Verify = async ({ secret, token, ip, action }) => {
  if (token.length > 2048) return "invalid";
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);
  let answer: {
    success?: boolean;
    action?: string;
    "error-codes"?: string[];
    metadata?: { result_with_testing_key?: boolean };
  };
  try {
    const response = await fetch(SITEVERIFY, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return "unavailable";
    answer = (await response.json()) as typeof answer;
  } catch {
    return "unavailable";
  }
  if (answer["error-codes"]?.includes("internal-error")) return "unavailable";
  // Cloudflare's published test keys answer without an action; a real secret never gets that.
  const bound = answer.action === action || answer.metadata?.result_with_testing_key === true;
  return answer.success === true && bound ? "ok" : "invalid";
};

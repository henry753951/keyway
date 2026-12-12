import webpush from "web-push";
import type { Config } from "../../lib/config.ts";

/**
 * Web Push (VAPID). The public key is handed to browsers when they subscribe; the private
 * key stays in the API's environment. Push is off while either key is missing.
 */

export type PushConfig = Pick<
  Config,
  "WEB_PUSH_PUBLIC_KEY" | "WEB_PUSH_PRIVATE_KEY" | "WEB_PUSH_SUBJECT"
>;

export const pushPublicKey = (config: PushConfig): string | null =>
  config.WEB_PUSH_PUBLIC_KEY && config.WEB_PUSH_PRIVATE_KEY ? config.WEB_PUSH_PUBLIC_KEY : null;

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/** What the dashboard's service worker receives. */
export type PushPayload = {
  kind?: "sign_in_request" | "sign_in_closed";
  requestId?: string;
  title: string;
  body: string;
  /** Dashboard-relative deep link. */
  url: string;
  tag: string;
  /**
   * Buttons the service worker shows. Keyway's own (no `kind`) need `token`, which authorizes
   * one of them once; `open` opens `url`.
   */
  actions?: { action: string; title: string; kind?: "open" }[];
  token?: string;
};

export type PushResult = "sent" | "gone" | "retry" | "failed";
export type PushSender = (
  target: PushTarget,
  payload: PushPayload,
  options?: { ttlSeconds: number },
) => Promise<PushResult>;

/** "gone": the browser dropped the subscription, so the row is removed. */
export function createPushSender(config: PushConfig): PushSender {
  return async (target, payload, options) => {
    const publicKey = pushPublicKey(config);
    if (!publicKey || !config.WEB_PUSH_PRIVATE_KEY) return "failed";
    try {
      await webpush.sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(payload),
        {
          vapidDetails: {
            subject: config.WEB_PUSH_SUBJECT,
            publicKey,
            privateKey: config.WEB_PUSH_PRIVATE_KEY,
          },
          TTL: options?.ttlSeconds ?? 6 * 3600,
          urgency: "high",
          timeout: 10_000,
        },
      );
      return "sent";
    } catch (error) {
      const status =
        typeof error === "object" && error !== null && "statusCode" in error
          ? Number(error.statusCode)
          : 0;
      if (status === 404 || status === 410) return "gone";
      if (status === 400 || status === 403 || status === 413) return "failed";
      return "retry";
    }
  };
}

/** Only browser push services over HTTPS, so the API never posts to an arbitrary host. */
export function isPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      // Chrome/Android, Firefox, Safari/iOS and Edge (Windows) push services.
      [
        "fcm.googleapis.com",
        "push.services.mozilla.com",
        "push.apple.com",
        "notify.windows.com",
      ].some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
    );
  } catch {
    return false;
  }
}

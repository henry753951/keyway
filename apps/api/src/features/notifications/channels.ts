import type { Db } from "../../lib/db.ts";
import type { PushPayload, PushSender } from "./web-push.ts";

/**
 * Outside channels behind one interface. The delivery job only
 * understands the outcome: sent, retry (optionally not before a time), gone (nothing to
 * deliver to; skipped) or failed for good. Codes are stable identifiers, never addresses or
 * provider messages.
 */
export type DeliveryOutcome =
  | { status: "sent" }
  | { status: "retry"; code: string; notBefore?: Date | undefined }
  | { status: "gone"; code: string }
  | { status: "failed"; code: string };

export type OutgoingMessage = {
  title: string;
  body: string;
  /** Dashboard-relative deep link. */
  path: string;
  tag: string;
  actions?: PushPayload["actions"] | undefined;
  token?: string | undefined;
};

export type Recipient = {
  id: string;
  devices: { id: string; endpoint: string; p256dh: string; auth: string }[];
};

export type ChannelAdapter = {
  /** Quiet hours delay this channel: push lights up a phone. */
  respectsQuietHours: boolean;
  send(recipient: Recipient, message: OutgoingMessage): Promise<DeliveryOutcome>;
};
export type Channels = { PUSH: ChannelAdapter };

export function createPushChannel(
  db: Pick<Db, "pushSubscription">,
  sendPush: PushSender,
  enabled: boolean,
): ChannelAdapter {
  return {
    respectsQuietHours: true,
    async send(recipient, message) {
      if (!enabled) return { status: "gone", code: "not_configured" };
      if (!recipient.devices.length) return { status: "gone", code: "no_device" };
      const payload: PushPayload = {
        title: message.title,
        body: message.body,
        url: message.path,
        tag: message.tag,
        ...(message.actions?.length ? { actions: message.actions } : {}),
        ...(message.token ? { token: message.token } : {}),
      };
      const now = new Date();
      const results = await Promise.all(
        recipient.devices.map(async (device) => {
          const result = await sendPush(device, payload);
          if (result === "gone") await db.pushSubscription.deleteMany({ where: { id: device.id } });
          else
            await db.pushSubscription.updateMany({
              where: { id: device.id },
              data:
                result === "sent"
                  ? { lastSuccessAt: now, failures: 0 }
                  : { failures: { increment: 1 } },
            });
          return result;
        }),
      );
      if (results.includes("sent")) return { status: "sent" };
      if (results.includes("retry")) return { status: "retry", code: "push_retry" };
      if (results.every((result) => result === "gone"))
        return { status: "gone", code: "push_gone" };
      return { status: "failed", code: "push_rejected" };
    },
  };
}

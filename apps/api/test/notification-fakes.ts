import { randomUUID } from "node:crypto";

export type FakeNotification = {
  recipientId: string;
  topic: string;
  data: unknown;
  dedupeKey: string;
};

/**
 * The Prisma models `notify()` writes to, for tests with hand-made database fakes: no saved
 * preferences, and every new notification recorded (duplicate dedupe keys skipped, as the
 * unique index does).
 */
export function notificationFakes() {
  const notifications: FakeNotification[] = [];
  const deliveries: { notificationId: string; channel: string }[] = [];
  return {
    notifications,
    deliveries,
    models: {
      notificationPreference: {
        async findMany() {
          return [];
        },
      },
      notification: {
        async createManyAndReturn({ data }: { data: FakeNotification[] }) {
          const created: { id: string; recipientId: string }[] = [];
          for (const row of data) {
            if (notifications.some((existing) => existing.dedupeKey === row.dedupeKey)) continue;
            notifications.push(row);
            created.push({ id: randomUUID(), recipientId: row.recipientId });
          }
          return created;
        },
      },
      notificationDelivery: {
        async createMany({ data }: { data: { notificationId: string; channel: string }[] }) {
          deliveries.push(...data);
          return { count: data.length };
        },
      },
    },
  };
}

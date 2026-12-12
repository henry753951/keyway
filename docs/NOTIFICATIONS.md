# Notifications

Keyway notifies people through the in-app inbox and Web Push. Code lives in `apps/api/src/features/notifications/`.

- **Topics.** Each topic is one export in `catalog/<area>.ts` (account, security, membership, announcements, system); `catalog.ts` collects them. A topic may also override a channel per notification (`channels`): a 公告 posted without push skips push for everyone. Preferences are per category, not per topic.
- **Sending.** Features call `notify()` inside the same database transaction as the change. It only writes `Notification` rows and their pending `NotificationDelivery` rows, so a rolled-back change sends nothing.
- **Delivery.** A background job (`delivery.ts`) claims due deliveries with a lease and `SKIP LOCKED`, sends the push, retries with backoff (1, 5, 30, 120 minutes), holds back for quiet hours and gives up after a day.
- **HTTP.** `contracts.ts` holds the request and response schemas; `routes.ts` only wires them to the services (`inbox.ts`, `preferences.ts`, `push-devices.ts`, `act.ts`).

## Why an outbox for one channel

Web push is the only delivery channel left, and the outbox (delivery rows, leases, retries) is more than one channel strictly needs. It stays on purpose: adding a channel would be a new delivery row kind rather than a redesign.

### Archive

The inbox offers 封存 and 封存已讀. Choose 已封存 to restore a notification within
its retention period. Only the original recipient can archive or restore a visible
topic. Delivery-only rows are excluded. Archiving cancels pending deliveries and
keeps delivery history. A push already in transit may still arrive. Restoring does
not replay it. The API uses POST /notifications/archive, /notifications/archive-read
and /notifications/restore under /api/v1. Use GET /api/v1/notifications?archived=true
to list archived rows. The migration treats previously hidden rows as delivery-only.

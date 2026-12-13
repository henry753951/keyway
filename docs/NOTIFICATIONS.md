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

## Announcement email

An author who can already publish an announcement can select **強制 Email 通知** on creation (`forceEmail: true`). It defaults to off. This option uses the existing SMTP or Resend configuration. The options response exposes only `poster.emailConfigured`. Without a mailer the API rejects this request with `email_not_configured` before creating a post. Configuration does not prove that the provider will accept a message.

Only administrators may address everyone. Other posters retain their existing choices and posting limits. The preview's `emailRecipients` counts unique people with a valid address, excluding the sender, disabled users and automation accounts. An all-person or role audience can include pending invitations. Selecting email is independent of push settings and quiet hours. All selected eligible recipients, including pending and unverified addresses, receive the title and full announcement in both HTML and plain text. Relative links resolve against the portal origin. Check the audience and omit sensitive material before sending. Portal links still require authorization and later edits or removal cannot retract emailed content. No invite, password or activation token is issued.

The posting transaction queues one delivery per person. Edits do not enqueue another message. Each delivery checks that the person's original address, current eligibility, audience and announcement still match. Deleted, expired and stale posts cannot start new sends. A provider may already have accepted an in-flight message. The feedback in `delivery.email` is limited to the author and administrators, with counts only. Sent indicates provider acceptance. A temporary rate limit retries after 1, 5, 30 and 120 minutes. A rejection is final. A timed-out or interrupted send is marked unknown to avoid duplicate SMTP mail. Each message has a unique Resend idempotency key. Delivery stops after one day.

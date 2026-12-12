import assert from "node:assert/strict";
import test from "node:test";
import {
  catalog,
  mfaChanged,
  newSignIn,
  renderStored,
} from "../src/features/notifications/catalog.ts";
import { notify } from "../src/features/notifications/notify.ts";
import { settingsError } from "../src/features/notifications/preferences.ts";
import { cleanLabel } from "../src/features/notifications/push-devices.ts";
import {
  backoffMinutes,
  giveUpAfterMs,
  isStale,
  nextAttempt,
  quietUntil,
} from "../src/features/notifications/schedule.ts";
import {
  categories,
  channelEnabled,
  visibleCategories,
} from "../src/features/notifications/topics.ts";
import { isPushEndpoint } from "../src/features/notifications/web-push.ts";
import { notificationFakes } from "./notification-fakes.ts";

const minute = 60_000;

test("retries back off 1, 5, 30 then 120 minutes and stop a day after creation", () => {
  const created = new Date("2026-11-28T00:00:00Z");
  const now = new Date(created.getTime() + minute);
  assert.deepEqual(
    [1, 2, 3, 4, 9].map(
      (failures) => (nextAttempt(failures, created, now)!.getTime() - now.getTime()) / minute,
    ),
    [1, 5, 30, 120, 120],
  );
  assert.deepEqual(backoffMinutes, [1, 5, 30, 120]);
  // A provider's Retry-After is never shortened.
  const later = new Date(now.getTime() + 3 * 3_600_000);
  assert.equal(nextAttempt(1, created, now, later)?.getTime(), later.getTime());
  const nearlyDayOld = new Date(created.getTime() + giveUpAfterMs - 10 * minute);
  assert.equal(nextAttempt(3, created, nearlyDayOld), null, "past 24h the delivery is given up");
  assert.equal(isStale(created, new Date(created.getTime() + giveUpAfterMs + 1)), true);
  assert.equal(isStale(created, new Date(created.getTime() + giveUpAfterMs)), false);
});

test("quiet hours hold push until they end, across midnight and in the recipient's zone", () => {
  const quiet = { start: 22 * 60, end: 7 * 60, timeZone: "Asia/Taipei" };
  // 23:30 in Taipei is 15:30 UTC; quiet hours end at 07:00 Taipei = 23:00 UTC.
  assert.equal(
    quietUntil(new Date("2026-11-28T15:30:00Z"), quiet)?.toISOString(),
    "2026-11-28T23:00:00.000Z",
  );
  assert.equal(
    quietUntil(new Date("2026-11-28T20:15:42.500Z"), quiet)?.toISOString(),
    "2026-11-28T23:00:00.000Z",
  );
  assert.equal(quietUntil(new Date("2026-11-28T23:00:00Z"), quiet), null, "07:00 is outside");
  assert.equal(quietUntil(new Date("2026-11-28T05:00:00Z"), quiet), null);
  const daytime = { start: 12 * 60, end: 13 * 60, timeZone: "UTC" };
  assert.equal(
    quietUntil(new Date("2026-11-28T12:59:00Z"), daytime)?.toISOString(),
    "2026-11-28T13:00:00.000Z",
  );
  assert.equal(quietUntil(new Date("2026-11-28T12:00:00Z"), null), null);
  assert.equal(quietUntil(new Date(), { ...daytime, timeZone: "Not/AZone" }), null);
});

test("every channel follows the saved switch or default; admins see system", () => {
  // 公告 always reaches the list and the bell; nothing else is required.
  for (const category of visibleCategories(true))
    assert.deepEqual(
      categories[category].required,
      category === "announcements" ? ["inbox"] : undefined,
      category,
    );
  assert.equal(channelEnabled("announcements", "inbox", { inbox: false }), true);
  assert.equal(channelEnabled("security", "push", undefined), true);
  assert.equal(channelEnabled("security", "push", { push: false }), false);
  assert.equal(channelEnabled("system", "push", undefined), false);
  assert.equal(channelEnabled("system", "inbox", undefined), true);
  assert.deepEqual(visibleCategories(false), [
    "account",
    "security",
    "membership",
    "announcements",
  ]);
  assert.deepEqual(visibleCategories(true), [
    "account",
    "security",
    "membership",
    "announcements",
    "system",
  ]);
});

test("notify writes one row per recipient, skips the actor, and dedupes retries", async () => {
  const fakes = notificationFakes();
  const tx = fakes.models as unknown as Parameters<typeof notify>[0];
  const input = {
    recipients: ["a", "b", "a", "actor"],
    subject: { type: "user", id: "a" },
    actorId: "actor",
    data: { change: "enabled" as const },
    dedupeKey: "security.mfa_changed:test",
  };
  assert.equal(await notify(tx, mfaChanged, input), 2);
  assert.equal(await notify(tx, mfaChanged, input), 0, "a retried producer adds nothing");
  assert.deepEqual(
    fakes.notifications.map((row) => [row.recipientId, row.dedupeKey]),
    [
      ["a", "security.mfa_changed:test:a"],
      ["b", "security.mfa_changed:test:b"],
    ],
  );
  // Security defaults: push for each recipient.
  assert.deepEqual(fakes.deliveries.map((row) => row.channel).sort(), ["PUSH", "PUSH"]);
  await assert.rejects(
    notify(tx, newSignIn, { ...input, data: { device: "" } as never }),
    "invalid data never reaches the table",
  );
});

test("stored rows render through the registry; unknown or invalid ones do not", () => {
  const context = { actorName: null, timeZone: "Asia/Taipei" };
  const rendered = renderStored(
    {
      topic: "security.new_sign_in",
      subjectType: "session",
      subjectId: "s1",
      data: {
        device: "Chrome · macOS",
        method: "PASSKEY",
        ipAddress: null,
        at: "2026-11-28T01:02:00.000Z",
      },
    },
    context,
  );
  assert.equal(rendered?.title, "新裝置登入");
  assert.match(rendered!.body, /Chrome · macOS/);
  assert.match(rendered!.body, /09:02/, "dates are in the recipient's time zone");
  assert.equal(rendered?.tag, "security.new_sign_in:s1");
  assert.equal(
    renderStored({ topic: "nope.topic", subjectType: "x", subjectId: "y", data: {} }, context),
    null,
  );
  assert.equal(
    renderStored(
      { topic: "security.new_sign_in", subjectType: "x", subjectId: "y", data: { device: 1 } },
      context,
    ),
    null,
  );
  for (const topic of catalog.values()) assert.match(topic.key, /^[a-z]+(\.[a-z_]+)+$/);
});

test("push endpoints are limited to browser push services over HTTPS", () => {
  assert.equal(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(isPushEndpoint("https://web.push.apple.com/QF"), true);
  assert.equal(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"), true);
  assert.equal(isPushEndpoint("http://fcm.googleapis.com/fcm/send/abc"), false);
  assert.equal(isPushEndpoint("https://fcm.googleapis.com.evil.test/x"), false);
  assert.equal(isPushEndpoint("https://user:pw@fcm.googleapis.com/x"), false);
  assert.equal(isPushEndpoint("https://fcm.googleapis.com:8443/x"), false);
  assert.equal(isPushEndpoint("https://127.0.0.1/x"), false);
});

test("settings changes are checked before anything is saved", () => {
  const on = (category: string) => ({ category, channel: "push" as const, enabled: true });
  assert.equal(settingsError(false, { preferences: [on("security")] }), null);
  // Members cannot switch administrator categories, nor unknown ones.
  assert.equal(settingsError(false, { preferences: [on("system")] }), "invalid_category");
  assert.equal(settingsError(true, { preferences: [on("system")] }), null);
  assert.equal(settingsError(true, { preferences: [on("nope")] }), "invalid_category");
  const quiet = { start: 1320, end: 420, timeZone: "Asia/Taipei" };
  assert.equal(settingsError(false, { quietHours: quiet }), null);
  assert.equal(settingsError(false, { quietHours: null }), null);
  for (const bad of [
    { ...quiet, end: 1320 },
    { ...quiet, start: 1440 },
    { ...quiet, start: 10 },
    { ...quiet, timeZone: "Mars/Olympus" },
  ])
    assert.equal(settingsError(false, { quietHours: bad }), "invalid_quiet_hours");
});

test("device labels become one clean line", () => {
  assert.equal(cleanLabel("  My\n\tMac\u0000 "), "My Mac");
  assert.equal(cleanLabel("x".repeat(150)).length, 100);
  assert.equal(cleanLabel(" \n "), "");
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  admission,
  boundedStay,
  broadPattern,
  guestKeys,
  guestSubject,
  normalizeEmail,
  parsePattern,
  patternMatches,
  SESSION_ONLY_SECONDS,
} from "../src/features/gateway-guests/admission.ts";
import { readFlow, signFlow } from "../src/features/gateway-guests/flow-token.ts";
import { GuestMailQueue, guestMail } from "../src/features/gateway-guests/mail.ts";

const now = new Date("2026-12-04T00:00:00Z");

test("emails normalize to lower case with punycode domains, and junk is refused", () => {
  assert.equal(normalizeEmail("  Ming@SCHOOL.example.TEST "), "ming@school.example.test");
  assert.equal(normalizeEmail("a@bücher.de"), "a@xn--bcher-kva.de");
  for (const bad of [
    "",
    "no-at",
    "a@a@example.org",
    "a@example.org/x",
    "a@example.org%2ecom",
    "a@example.org#x",
    "@x.tw",
    "a@",
    "a@localhost",
    "a b@x.tw",
    "a@x.tw>",
    `${"x".repeat(65)}@x.tw`,
  ])
    assert.equal(normalizeEmail(bad), null, bad);
});

test("patterns: exact domain, any subdomain or one address; too broad ones are refused", () => {
  const parsed = (value: string) => {
    const result = parsePattern(value);
    assert.ok("pattern" in result, value);
    return result;
  };
  assert.equal(parsed("*@SCHOOL.example.test").text, "*@school.example.test");
  assert.equal(parsed("*@*.example.test").text, "*@*.example.test");
  assert.equal(parsed("Prof@Lab.org").text, "prof@lab.org");
  assert.deepEqual(parsePattern("*@*"), { problem: "too_broad" });
  assert.deepEqual(parsePattern("*@com"), { problem: "too_broad" });
  assert.deepEqual(parsePattern("*@*.tw"), { problem: "too_broad" });
  assert.deepEqual(parsePattern("*x@school.example.test"), { problem: "invalid_pattern" });
  assert.deepEqual(parsePattern("*@school..tw"), { problem: "invalid_pattern" });
  assert.equal(broadPattern("*@*.example.test"), true);
  assert.equal(broadPattern("*@school.example.test"), false);
  const domain = parsed("*@school.example.test").pattern;
  assert.equal(patternMatches(domain, "a@school.example.test"), true);
  assert.equal(patternMatches(domain, "a@mail.school.example.test"), false, "exact domain only");
  assert.equal(patternMatches(domain, "a@evilschool.example.test"), false);
  const subs = parsed("*@*.example.test").pattern;
  assert.equal(patternMatches(subs, "a@school.example.test"), true);
  assert.equal(patternMatches(subs, "a@example.test"), false);
  assert.equal(patternMatches(subs, "a@xexample.test"), false);
});

test("admission order: revoked, then a current grant, then deny, then allow", () => {
  const patterns = [
    { effect: "ALLOW" as const, pattern: "*@school.example.test" },
    { effect: "DENY" as const, pattern: "bad@school.example.test" },
  ];
  const active = { status: "ACTIVE" as const, expiresAt: null };
  assert.deepEqual(
    admission({ status: "REVOKED", expiresAt: null }, patterns, "a@school.example.test", now),
    {
      admitted: false,
      reason: "revoked",
    },
  );
  assert.equal(
    admission(active, patterns, "bad@school.example.test", now).reason,
    "guest_list",
    "a grant wins over deny",
  );
  assert.equal(
    admission(
      { status: "ACTIVE", expiresAt: new Date(now.getTime() - 1) },
      patterns,
      "a@school.example.test",
      now,
    ).reason,
    "expired",
    "an invitation's end is not renewed by a pattern",
  );
  assert.equal(admission(null, patterns, "bad@school.example.test", now).reason, "denied_pattern");
  assert.deepEqual(admission(null, patterns, "a@school.example.test", now), {
    admitted: true,
    reason: "pattern",
    createGrant: true,
  });
  assert.equal(admission(null, patterns, "a@example.net", now).reason, "not_admitted");
  // A PATTERN grant stands only while the rules still admit the address.
  const derived = { status: "ACTIVE" as const, expiresAt: null, source: "PATTERN" as const };
  assert.equal(admission(derived, patterns, "a@school.example.test", now).admitted, true);
  assert.equal(
    admission(derived, patterns, "bad@school.example.test", now).reason,
    "denied_pattern",
    "a DENY rule ends a grant a pattern made",
  );
  assert.equal(
    admission(derived, [], "a@school.example.test", now).reason,
    "not_admitted",
    "without its ALLOW rule the grant no longer admits",
  );
  assert.equal(
    admission({ ...active, source: "INVITE" }, [], "a@school.example.test", now).reason,
    "guest_list",
    "an invitation does not depend on the rules",
  );
});

test("a guest's sub is stable per app and differs between apps", () => {
  const keys = guestKeys("storage-key-for-tests-only-0123456789");
  const a = guestSubject(keys.subject, "route-a", "x@school.example.test");
  assert.match(a, /^external:[a-z2-7]{26}$/);
  assert.equal(a, guestSubject(keys.subject, "route-a", "x@school.example.test"));
  assert.notEqual(a, guestSubject(keys.subject, "route-b", "x@school.example.test"));
  assert.notEqual(
    a,
    guestSubject(
      guestKeys("another-key-0123456789abcdef").subject,
      "route-a",
      "x@school.example.test",
    ),
  );
});

test("the stay is bounded by the app and the 30-day cap; 只在這次 is a session cookie", () => {
  assert.deepEqual(boundedStay(0, 7 * 86_400), {
    seconds: SESSION_ONLY_SECONDS,
    persistent: false,
  });
  assert.deepEqual(boundedStay(30 * 86_400, 7 * 86_400), { seconds: 7 * 86_400, persistent: true });
  assert.deepEqual(boundedStay(90 * 86_400, 90 * 86_400), {
    seconds: 30 * 86_400,
    persistent: true,
  });
});

test("flow tokens are signed, expire and cannot be altered", () => {
  const key = guestKeys("storage-key-for-tests-only-0123456789").flow;
  const flow = {
    routeId: crypto.randomUUID(),
    returnTo: "https://a.apps.test/x",
    state: "s".repeat(43),
    optional: true,
  };
  const token = signFlow(key, flow, now.getTime());
  assert.deepEqual(readFlow(key, token, now.getTime()), flow);
  assert.equal(readFlow(key, token, now.getTime() + 16 * 60_000), null, "expired");
  const [body, mac] = token.split(".");
  const forged = Buffer.from(
    Buffer.from(body!, "base64url").toString().replace("/x", "/y"),
  ).toString("base64url");
  assert.equal(readFlow(key, `${forged}.${mac}`, now.getTime()), null);
  assert.equal(
    readFlow(guestKeys("other-key-0123456789abcdefghij").flow, token, now.getTime()),
    null,
  );
});

test("guest mail is bilingual, subjects have no line breaks, and the queue answers before sending", async () => {
  const mail = guestMail.code("Lab\r\nNotes", "123456", "https://portal.test/g/l/x");
  assert.doesNotMatch(mail.subject, /[\r\n]/);
  assert.match(mail.text, /驗證碼是 123456/);
  assert.match(mail.text, /Your code is 123456/);
  const sent: string[] = [];
  const queue = new GuestMailQueue({ send: async ({ to }) => void sent.push(to) }, 1);
  assert.equal(queue.push("a@x.tw", mail), true);
  assert.equal(sent.length, 0, "nothing is sent on the request's time");
  await queue.idle();
  assert.deepEqual(sent, ["a@x.tw"]);
});

test("invalid domain suffixes cannot broaden a guest rule", () => {
  for (const suffix of ["/path", ":80", "?q", "#fragment", "%2etest", "\\path"]) {
    assert.deepEqual(parsePattern(`*@example.org${suffix}`), { problem: "invalid_pattern" });
  }
});
test("without outbound mail the guest queue is disabled", () => {
  const queue = new GuestMailQueue(null);
  assert.equal(
    queue.push("guest@example.org", guestMail.code("App", "123456", "https://example.org/")),
    false,
  );
  assert.equal(queue.size, 0);
});

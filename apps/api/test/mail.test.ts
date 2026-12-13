import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../src/lib/config.ts";
import { createMailer, MailFailure, smtpMailer } from "../src/lib/mail.ts";

const base = {
  DATABASE_URL: "postgresql://localhost:5432/keyway_test",
  PUBLIC_ORIGIN: "https://login.example.com",
  OTP_SECRET: "01234567890123456789012345678901",
};
const key = "re_test1234567890";
const from = "Keyway <keyway@example.com>";
const message = { to: "a@example.com", subject: "Hi", text: "Body", idempotencyKey: "k1" };

test("mail settings come as a pair, with one provider", () => {
  assert.equal(readConfig(base).MAIL_FROM, undefined);
  assert.ok(readConfig({ ...base, RESEND_API_KEY: key, MAIL_FROM: from }));
  assert.ok(readConfig({ ...base, SMTP_URL: "smtps://u:p@smtp.example.com:465", MAIL_FROM: from }));
  assert.throws(() => readConfig({ ...base, RESEND_API_KEY: key }), /MAIL_FROM/);
  assert.throws(() => readConfig({ ...base, MAIL_FROM: from }), /MAIL_FROM/);
  assert.throws(
    () =>
      readConfig({
        ...base,
        RESEND_API_KEY: key,
        SMTP_URL: "smtp://smtp.example.com",
        MAIL_FROM: from,
      }),
    /not both/,
  );
  assert.throws(() =>
    readConfig({ ...base, SMTP_URL: "https://smtp.example.com", MAIL_FROM: from }),
  );
  assert.throws(() => readConfig({ ...base, RESEND_API_KEY: key, MAIL_FROM: "a\r\nBcc: x@y.z" }));
  assert.equal(createMailer({ MAIL_FROM: undefined, RESEND_API_KEY: key }), null);
});

test("Resend gets one JSON message with the key and idempotency key", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const mailer = createMailer({ RESEND_API_KEY: key, MAIL_FROM: from }, async (url, init) => {
    calls.push({ url: String(url), init: init! });
    return new Response('{"id":"x"}', { status: 200 });
  })!;
  await mailer.send(message);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://api.resend.com/emails");
  const headers = calls[0]!.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${key}`);
  assert.equal(headers["Idempotency-Key"], "k1");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    from,
    to: ["a@example.com"],
    subject: "Hi",
    text: "Body",
  });
});

test("Resend failures are classified without their body", async () => {
  const kind = async (respond: () => Promise<Response>) => {
    const mailer = createMailer({ RESEND_API_KEY: key, MAIL_FROM: from }, respond)!;
    const error = await mailer.send(message).then(
      () => null,
      (failure: unknown) => failure,
    );
    assert.ok(error instanceof MailFailure);
    assert.ok(!error.message.includes("secret-body"));
    return error.kind;
  };
  const status = (code: number) => async () => new Response("secret-body", { status: code });
  assert.equal(await kind(status(429)), "limited");
  assert.equal(await kind(status(422)), "rejected");
  assert.equal(await kind(status(408)), "unknown");
  assert.equal(await kind(status(500)), "unknown");
  assert.equal(
    await kind(async () => {
      throw new TypeError("fetch failed");
    }),
    "unknown",
  );
});

test("SMTP sends from the configured sender and keeps only the reply code", async () => {
  const sent: unknown[] = [];
  await smtpMailer("smtp://x", from, {
    async sendMail(mail) {
      sent.push(mail);
    },
  }).send(message);
  assert.deepEqual(sent, [{ from, to: "a@example.com", subject: "Hi", text: "Body" }]);
  const kind = async (error: unknown) => {
    const failure = await smtpMailer("smtp://x", from, {
      async sendMail() {
        throw error;
      },
    })
      .send(message)
      .then(
        () => null,
        (value: unknown) => value,
      );
    assert.ok(failure instanceof MailFailure);
    assert.ok(!failure.message.includes("pass"));
    return failure.kind;
  };
  assert.equal(
    await kind(Object.assign(new Error("550 user unknown"), { responseCode: 550 })),
    "rejected",
  );
  assert.equal(
    await kind(Object.assign(new Error("421 try later"), { responseCode: 421 })),
    "limited",
  );
  assert.equal(await kind(new Error("connect ECONNREFUSED pass")), "unknown");
});

test("SMTP and Resend preserve both email alternatives", async () => {
  const rich = { ...message, html: "<p>Body</p>" };
  const smtp = smtpMailer("smtp://smtp.example.com", from, {
    async sendMail(mail) {
      assert.equal(mail.html, rich.html);
      assert.equal(mail.text, rich.text);
    },
  });
  await smtp.send(rich);
  const resend = createMailer({ RESEND_API_KEY: key, MAIL_FROM: from }, async (_, init) => {
    const mail = JSON.parse(String(init!.body));
    assert.equal(mail.html, rich.html);
    assert.equal(mail.text, rich.text);
    return new Response("{}");
  })!;
  await resend.send(rich);
});

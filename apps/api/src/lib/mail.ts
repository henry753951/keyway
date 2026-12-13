import nodemailer from "nodemailer";
import type { Config } from "./config.ts";

/** Why a message was not sent. `unknown`: the provider may still have accepted it. */
export class MailFailure extends Error {
  readonly kind: "rejected" | "limited" | "unknown";
  constructor(kind: "rejected" | "limited" | "unknown", message: string) {
    super(message);
    this.name = "MailFailure";
    this.kind = kind;
  }
}

export type Message = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Resend keeps one message per key for 24 hours, so a retried request is not sent twice (SMTP ignores it). */
  idempotencyKey?: string;
};

/** Sends one message; resolves once the provider accepted it (not proof of inbox delivery). */
export type Mailer = { send(message: Message): Promise<void> };

const RESEND_URL = "https://api.resend.com/emails";

type MailConfig = Pick<Config, "RESEND_API_KEY" | "SMTP_URL" | "MAIL_FROM">;

/** The configured mailer (Resend or SMTP), or null when mail is off (email features then stay off). */
export function createMailer(config: MailConfig, send: typeof fetch = fetch): Mailer | null {
  const { RESEND_API_KEY: key, SMTP_URL: smtp, MAIL_FROM: from } = config;
  if (!from) return null;
  if (key) return resendMailer(key, from, send);
  if (smtp) return smtpMailer(smtp, from);
  return null;
}

function resendMailer(key: string, from: string, send: typeof fetch): Mailer {
  return {
    async send({ to, subject, text, html, idempotencyKey }) {
      let response: Response;
      try {
        response = await send(RESEND_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
          },
          body: JSON.stringify({ from, to: [to], subject, text, html }),
          signal: AbortSignal.timeout(10_000),
          redirect: "error",
        });
      } catch {
        throw new MailFailure("unknown", "Resend could not be reached");
      }
      // The body (message ID or error) is not needed, and never reaches logs: it may echo input.
      await response.body?.cancel();
      if (response.ok) return;
      if (response.status === 429) throw new MailFailure("limited", "Resend rate limit");
      throw new MailFailure(
        response.status >= 400 && response.status < 500 && response.status !== 408
          ? "rejected"
          : "unknown",
        `Resend response ${response.status}`,
      );
    },
  };
}

/** Minimal transport shape, so tests can stand in for nodemailer. */
export type SmtpTransport = {
  sendMail(message: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<unknown>;
};

export function smtpMailer(
  url: string,
  from: string,
  transport: SmtpTransport = nodemailer.createTransport({
    url,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  }),
): Mailer {
  return {
    async send({ to, subject, text, html }) {
      try {
        await transport.sendMail({ from, to, subject, text, ...(html ? { html } : {}) });
      } catch (error) {
        // Only the SMTP reply code is kept: messages can echo credentials or addresses.
        const code = (error as { responseCode?: unknown }).responseCode;
        if (typeof code !== "number") throw new MailFailure("unknown", "SMTP server unreachable");
        if (code === 421 || code === 450 || code === 451 || code === 452)
          throw new MailFailure("limited", `SMTP reply ${code}`);
        throw new MailFailure(code >= 500 ? "rejected" : "unknown", `SMTP reply ${code}`);
      }
    },
  };
}

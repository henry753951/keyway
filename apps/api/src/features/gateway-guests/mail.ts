import type { Mailer } from "../../lib/mail.ts";

/**
 * Mail to external people: plain text, Chinese then English (international collaborators),
 * subjects without line breaks. Sent from a small in-process queue, so a sign-in request is
 * answered before (and whether or not) any mail goes out: the response time says nothing about
 * whether the address could be admitted.
 */

const line = (value: string) => value.replace(/[\r\n]+/g, " ").slice(0, 200);
const both = (zh: string, en: string) => `${zh}\n\n—\n\n${en}\n`;

export type GuestMail = { to: string; subject: string; text: string };

export const guestMail = {
  code: (app: string, code: string, link: string): GuestMail => ({
    to: "",
    subject: line(`「${app}」登入驗證碼 ${code} · Sign-in code for ${app}`),
    text: both(
      `你的驗證碼是 ${code}，10 分鐘內有效。\n\n也可以在同一個瀏覽器開啟這個連結繼續登入：\n${link}\n\n若不是你本人操作，請忽略此信。`,
      `Your code is ${code}. It is valid for 10 minutes.\n\nYou can also open this link in the same browser to continue:\n${link}\n\nIf you did not ask for this, ignore this email.`,
    ),
  }),
  notice: (app: string): GuestMail => ({
    to: "",
    subject: line(`你目前不能使用「${app}」 · You can't use ${app} yet`),
    text: both(
      `有人用這個 email 嘗試登入「${app}」，但這個 email 目前不能使用。如有需要，請聯絡邀請你的人。\n\n若不是你本人操作，請忽略此信。`,
      `Someone tried to sign in to ${app} with this email, but it cannot be used there yet. If you need access, contact the person who invited you.\n\nIf this wasn't you, ignore this email.`,
    ),
  }),
  granted: (app: string, url: string, until: string | null): GuestMail => ({
    to: "",
    subject: line(`你已可以使用「${app}」 · You now have access to ${app}`),
    text: both(
      `你已可以使用「${app}」${until ? `，期限到 ${until}` : ""}。\n\n${url}`,
      `You can now use ${app}${until ? ` until ${until}` : ""}.\n\n${url}`,
    ),
  }),
  invited: (app: string, inviter: string, url: string, until: string | null): GuestMail => ({
    to: "",
    subject: line(`${inviter} 邀請你使用「${app}」 · ${inviter} invited you to ${app}`),
    text: both(
      `${inviter} 邀請你使用「${app}」${until ? `，期限到 ${until}` : ""}。開啟下面的網址，用這個 email 收驗證碼登入。\n\n${url}`,
      `${inviter} invited you to ${app}${until ? ` until ${until}` : ""}. Open the link below and sign in with a code sent to this email.\n\n${url}`,
    ),
  }),
  declined: (app: string): GuestMail => ({
    to: "",
    subject: line(`「${app}」的申請未通過 · Your request for ${app}`),
    text: both(`你使用「${app}」的申請未通過。`, `Your request to use ${app} was not approved.`),
  }),
};

/** A bounded queue drained in the background, one mail at a time; overflow is dropped. */
export class GuestMailQueue {
  private readonly items: GuestMail[] = [];
  private running = false;
  private readonly mailer: Mailer | null;
  private readonly limit: number;
  constructor(mailer: Mailer | null, limit = 500) {
    this.mailer = mailer;
    this.limit = limit;
  }
  get size() {
    return this.items.length;
  }
  push(to: string, mail: GuestMail): boolean {
    if (!this.mailer || this.items.length >= this.limit) return false;
    this.items.push({ ...mail, to });
    if (!this.running) setImmediate(() => void this.drain());
    return true;
  }
  /** Waits until the queue is empty (tests). */
  async idle(): Promise<void> {
    while (this.running || this.items.length)
      await new Promise((resolve) => setTimeout(resolve, 5));
  }
  private async drain() {
    if (this.running) return;
    this.running = true;
    try {
      for (let next = this.items.shift(); next; next = this.items.shift())
        await this.mailer?.send(next).catch(() => undefined);
    } finally {
      this.running = false;
    }
  }
}

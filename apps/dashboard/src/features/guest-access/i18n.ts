import { useState } from "react";
import { CHALLENGE_FAILED, waitText } from "@/features/auth/human-check";

function waitTextEn(seconds: number): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (seconds >= 3600) return unit(Math.ceil(seconds / 3600), "hour");
  if (seconds >= 60) return unit(Math.ceil(seconds / 60), "minute");
  return unit(Math.max(1, Math.ceil(seconds)), "second");
}

/**
 * External people's pages speak Chinese and English: the choice is a
 * per-browser convenience, defaulting to the browser's language.
 */

export type Lang = "zh" | "en";
const KEY = "keyway.guest.lang";

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {
    /* Storage may be blocked; the browser's language decides. */
  }
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function useLang() {
  const [lang, setLang] = useState<Lang>(initial);
  return {
    lang,
    toggle: () => {
      const next = lang === "zh" ? "en" : "zh";
      setLang(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* Only this page remembers it then. */
      }
    },
  };
}

const zh = {
  signInTo: (app: string) => `登入「${app}」`,
  member: "Keyway 成員",
  memberHint: "使用 Keyway 帳號或 Passkey",
  external: "外部人員",
  externalHint: "用 email 收驗證碼",
  skip: "先不登入，返回",
  contact: (email: string) => `有問題請聯絡 ${email}`,
  emailTitle: "輸入你的 email",
  emailHint: "我們會寄驗證碼與登入連結給你。",
  emailPlaceholder: "name@example.com",
  send: "寄送驗證碼",
  back: "返回",
  checkTitle: "查看信箱",
  checkHint: (email: string, app: string) =>
    `如果 ${email} 可以使用「${app}」，你會在幾分鐘內收到信。`,
  codeLabel: "6 位數驗證碼",
  stay: "保持登入",
  stayOnce: "只在這次",
  stayDays: (days: number) => `${days} 天`,
  continue: "繼續",
  linkTip: "也可以在這個瀏覽器按信裡的連結。",
  resendIn: (seconds: number) => `${seconds} 秒後可重新寄送`,
  resend: "重新寄送",
  otherEmail: "換一個 email",
  wrongCode: (left: number) => `驗證碼不正確，還可以再試 ${left} 次。`,
  expiredCode: "驗證碼已過期，請重新寄送。",
  tooMany: "嘗試太多次，請稍後再試。",
  tooManyWait: (seconds: number) => `嘗試太多次，請 ${waitText(seconds)}後再試。`,
  noCode: "已重新寄送。若仍未收到，可能是嘗試太多次，請稍後再試。",
  challengeFailed: CHALLENGE_FAILED,
  invalidEmail: "請輸入有效的 email。",
  mailUnavailable: "暫時無法寄信，請稍後再試。",
  network: "無法連線，請稍後再試。",
  nameTitle: "要怎麼稱呼你？",
  nameHint: (app: string) => `這個名字會提供給「${app}」。`,
  namePlaceholder: "名字",
  skipName: "略過",
  requestTitle: (app: string) => `你還不能使用「${app}」`,
  requestHint: "可以向負責人申請。",
  messageLabel: "想說的話（選填）",
  sendRequest: "送出申請",
  requestSent: (email: string) => `已送出申請，負責人回覆後會寄信到 ${email}。`,
  requestPending: (email: string) => `申請正在等待回覆，結果會寄到 ${email}。`,
  requestCooldown: "申請未通過，請過幾天再試或聯絡負責人。",
  denied: (app: string) => `你目前無法使用「${app}」，請聯絡邀請你的人。`,
  memberEmail: "這個 email 屬於 Keyway 帳號，請改用「Keyway 成員」登入。",
  useMember: "改用 Keyway 成員登入",
  invalidFlow: "這個登入頁已過期，請回到應用重新開啟。",
  linkTitle: (app: string) => `繼續登入「${app}」？`,
  linkAs: (email: string) => `以 ${email} 登入`,
  linkOtherBrowser: "請在原本申請登入的瀏覽器開啟這個連結，或在那裡輸入信中的驗證碼。",
  linkExpired: "這個連結已失效，請回到應用重新登入。",
  signedInAs: (email: string) => `目前以 ${email} 登入`,
  notYou: "不是你？",
  meTitle: "外部人員",
  until: (date: string) => `登入到 ${date}`,
  sessionOnly: "關閉瀏覽器後登出",
  apps: "可以使用的應用",
  noApps: "目前沒有可以使用的應用。",
  accessUntil: (date: string) => `可用到 ${date}`,
  signedOut: "訪客尚未登入",
  retry: "重試",
  signOut: "登出",
  signOutHint: "登出後，所有應用都會一併登出。",
  memberSignIn: "改用 Keyway 帳號登入",
  lang: "English",
};
export type Words = typeof zh;

const en: Words = {
  signInTo: (app) => `Sign in to ${app}`,
  member: "Keyway member",
  memberHint: "Keyway account or Passkey",
  external: "Guest",
  externalHint: "Get a code by email",
  skip: "Not now, go back",
  contact: (email) => `Questions? Contact ${email}`,
  emailTitle: "Enter your email",
  emailHint: "We'll send you a code and a sign-in link.",
  emailPlaceholder: "name@example.com",
  send: "Send code",
  back: "Back",
  checkTitle: "Check your email",
  checkHint: (email, app) => `If ${email} can use ${app}, you'll get an email in a few minutes.`,
  codeLabel: "6-digit code",
  stay: "Stay signed in",
  stayOnce: "This time only",
  stayDays: (days) => (days === 1 ? "1 day" : `${days} days`),
  continue: "Continue",
  linkTip: "You can also open the link in the email in this browser.",
  resendIn: (seconds) => `Resend in ${seconds}s`,
  resend: "Resend",
  otherEmail: "Use another email",
  wrongCode: (left) => `Wrong code. ${left} ${left === 1 ? "try" : "tries"} left.`,
  expiredCode: "The code has expired. Send a new one.",
  tooMany: "Too many tries. Try again later.",
  tooManyWait: (seconds) => `Too many tries. Try again in ${waitTextEn(seconds)}.`,
  noCode: "Sent again. If nothing arrives, there may have been too many tries. Try again later.",
  challengeFailed: "Couldn't complete the security check. Reload the page or try another network.",
  invalidEmail: "Enter a valid email.",
  mailUnavailable: "Can't send email right now. Try again later.",
  network: "Can't connect. Try again later.",
  nameTitle: "What should we call you?",
  nameHint: (app) => `${app} will see this name.`,
  namePlaceholder: "Name",
  skipName: "Skip",
  requestTitle: (app) => `You can't use ${app} yet`,
  requestHint: "You can ask its owner for access.",
  messageLabel: "Message (optional)",
  sendRequest: "Send request",
  requestSent: (email) => `Request sent. We'll email ${email} when the owner answers.`,
  requestPending: (email) => `Your request is waiting for an answer. We'll email ${email}.`,
  requestCooldown: "Your request was not approved. Try again in a few days or contact the owner.",
  denied: (app) => `You can't use ${app} right now. Contact the person who invited you.`,
  memberEmail: "This email belongs to a Keyway account. Sign in as a Keyway member instead.",
  useMember: "Sign in as a Keyway member",
  invalidFlow: "This sign-in page has expired. Open the app again.",
  linkTitle: (app) => `Continue to ${app}?`,
  linkAs: (email) => `Sign in as ${email}`,
  linkOtherBrowser:
    "Open this link in the browser where you asked to sign in, or enter the code from the email there.",
  linkExpired: "This link has expired. Open the app and sign in again.",
  signedInAs: (email) => `Signed in as ${email}`,
  notYou: "Not you?",
  meTitle: "Guest",
  until: (date) => `Signed in until ${date}`,
  sessionOnly: "Signed out when you close the browser",
  apps: "Apps you can use",
  noApps: "No apps right now.",
  accessUntil: (date) => `Until ${date}`,
  signedOut: "You’re signed out",
  retry: "Try again",
  signOut: "Sign out",
  signOutHint: "Signing out signs you out of every app.",
  memberSignIn: "Sign in with a Keyway account",
  lang: "中文",
};

export const words: Record<Lang, Words> = { zh, en };

export const dateIn = (lang: Lang, value: string) =>
  new Intl.DateTimeFormat(lang === "zh" ? "zh-TW" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));

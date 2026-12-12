/*
 * Rows keep one rhythm (DESIGN.md §4.8): a value is one line and is cut, never wrapped. Text is
 * cut at its end; an identifier (a URL, an email, a path, a token, a hash) in its middle, so
 * both its start and its meaningful end stay readable:
 * `https://example.com/calendar-feed/Fz1…8Ss.ics`.
 */

export type TruncateMode = "auto" | "end" | "middle";

const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\//i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PATH = /^(\/|~\/|\.{1,2}\/|[a-z]:\\)/i;
/** A host, an IPv4 address or a CIDR, with an optional port: `gpu-1.example.com:22`. */
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\d+)?$/i;
const IPV6 = /^[0-9a-f]*:[0-9a-f:]*:[0-9a-f:./]*$/i;

/**
 * Whether a value reads as an identifier rather than prose: no spaces and either a known shape
 * (URL, email, path, host, IP address) or long enough with the separators identifiers use.
 */
export function isIdentifier(value: string): boolean {
  const text = value.trim();
  if (!text || /\s/.test(text)) return false;
  if ([URL_LIKE, EMAIL, PATH, HOST, IPV6].some((shape) => shape.test(text))) return true;
  return text.length >= 16 && /[/._:@=+-]|\d/.test(text) && /^[\x21-\x7e]+$/.test(text);
}

export function resolveTruncate(mode: TruncateMode, value: unknown, mono = false) {
  if (mode !== "auto") return mode;
  return typeof value === "string" && (mono || isIdentifier(value)) ? "middle" : "end";
}

/**
 * Where a middle cut splits `value`: the head may be cut (with an ellipsis), the tail always
 * shows. The tail is an email's `@domain`, a file's last characters and extension, or else the
 * last eight characters. Head + tail is always the whole value, so copying a cut value copies
 * all of it.
 */
export function splitMiddle(value: string): { head: string; tail: string } {
  const chars = [...value];
  if (chars.length <= 12) return { head: value, tail: "" };
  let tailLength = 8;
  const at = value.lastIndexOf("@");
  const extension = /\.[a-z0-9]{1,5}$/i.exec(value);
  if (at > 0 && EMAIL.test(value)) {
    tailLength = Math.min(Array.from(value.slice(at)).length, 20);
  } else if (extension) {
    tailLength = Math.min(extension[0].length + 3, 12);
  }
  // An email keeps its whole domain when it can; anything else keeps at most half, since the
  // start identifies the value as much as the end does.
  const isEmail = EMAIL.test(value) && at > 0;
  tailLength = Math.min(tailLength, isEmail ? chars.length - 4 : Math.floor(chars.length / 2));
  return {
    head: chars.slice(0, chars.length - tailLength).join(""),
    tail: chars.slice(chars.length - tailLength).join(""),
  };
}

/** Text the person has selected right now (a drag or long press), anywhere in `within`. */
export function hasSelectionIn(within?: Node | null): boolean {
  if (typeof window === "undefined") return false;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.toString().trim() === "") return false;
  if (!within) return true;
  return selection.anchorNode !== null && within.contains(selection.anchorNode);
}

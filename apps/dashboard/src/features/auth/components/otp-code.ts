/**
 * Turns whatever reached the code field into at most `length` ASCII digits: typed input,
 * a pasted "1234 5678" or "1234-5678", a whole sentence from an email, or full-width digits
 * from a Chinese input method (NFKC maps "１２３" to "123").
 */
export function normaliseOtp(
  raw: string,
  length: number,
  kind: "numeric" | "alphanumeric" = "numeric",
): string {
  const text = raw.normalize("NFKC");
  return (
    kind === "numeric" ? text.replace(/\D/g, "") : text.toUpperCase().replace(/[^A-Z0-9]/g, "")
  ).slice(0, length);
}

/** The slot sizes as groups: an even code splits in two halves (4 + 4, 3 + 3). */
export function otpGroups(length: number): number[] {
  return length % 2 === 0 && length >= 4 ? [length / 2, length / 2] : [length];
}

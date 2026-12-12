type HeaderValue = string | string[] | undefined;

const single = (value: HeaderValue) => (Array.isArray(value) ? value[0] : value);

/**
 * Whether a form post came from a page on this origin.
 *
 * The production proxy sends `Referrer-Policy: no-referrer`, and under that policy browsers send
 * `Origin: null` with form navigations even to the same origin. A null or absent Origin is then
 * accepted only when the browser itself reports `Sec-Fetch-Site: same-origin`; anything naming
 * another origin, or a cross-site fetch-metadata value, is refused.
 */
export function isSameOriginPost(
  headers: { origin?: HeaderValue; "sec-fetch-site"?: HeaderValue },
  origin: string,
): boolean {
  const sent = single(headers.origin);
  if (sent === origin) return true;
  if (sent !== undefined && sent !== "null") return false;
  return single(headers["sec-fetch-site"]) === "same-origin";
}

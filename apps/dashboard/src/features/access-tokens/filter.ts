import { expired, idle, type AccessToken } from "./client";

/** The token list's toolbar state, kept in the URL query (`?q=notebook&state=ended&sort=used`). */
export type TokenQuery = {
  q: string;
  state: "all" | "active" | "attention" | "ended";
  sort: "created" | "used" | "name";
};

export const tokenQueryDefaults: TokenQuery = { q: "", state: "all", sort: "created" };

const pick = <T extends string>(value: string, options: readonly T[], fallback: T): T =>
  options.find((option) => option === value) ?? fallback;

/** Unknown values in a shared URL fall back to the defaults instead of hiding everything. */
export function normalizeTokenQuery(query: TokenQuery): TokenQuery {
  return {
    q: query.q,
    state: pick(query.state, ["all", "active", "attention", "ended"], "all"),
    sort: pick(query.sort, ["created", "used", "name"], "created"),
  };
}

const DAY = 86_400_000;
export const ended = (token: AccessToken, now = Date.now()) =>
  Boolean(token.revokedAt) || expired(token, now);
/** Still working, but expiring within 14 days or unused for 90. */
export const needsAttention = (token: AccessToken, now = Date.now()) =>
  !ended(token, now) &&
  (idle(token, now) || (token.expiresAt !== null && Date.parse(token.expiresAt) - now <= 14 * DAY));

/** The tokens a toolbar state shows, in its order. Search matches name, prefix, apps and owner. */
export function filterTokens(
  tokens: readonly AccessToken[],
  query: TokenQuery,
  now = Date.now(),
): AccessToken[] {
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = tokens.filter((token) => {
    if (query.state === "active" && ended(token, now)) return false;
    if (query.state === "ended" && !ended(token, now)) return false;
    if (query.state === "attention" && !needsAttention(token, now)) return false;
    const text = [
      token.name,
      token.prefix,
      token.owner?.displayName,
      token.owner?.username,
      ...token.routes.flatMap((route) => [route.name, route.hostname]),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const used = (token: AccessToken) => (token.lastUsedAt ? Date.parse(token.lastUsedAt) : 0);
  return shown.sort((a, b) =>
    query.sort === "name"
      ? a.name.localeCompare(b.name)
      : query.sort === "used"
        ? used(b) - used(a) || a.name.localeCompare(b.name)
        : Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

export const isNarrowed = (query: TokenQuery) => query.q.trim() !== "" || query.state !== "all";

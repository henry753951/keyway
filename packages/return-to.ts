// Only known protocol continuation routes may leave the dashboard after login. The API applies
// the same rules before it names the destination on the sign-in page.
export function safeReturnTo(
  raw: string | null,
  oidcOrigin: string,
  samlOrigin?: string,
  portalOrigin?: string,
): string | null {
  if (!raw || raw.includes("\\") || raw.startsWith("//")) return null;
  if (!raw.startsWith("/") && !/^https?:\/\//i.test(raw)) return null;

  try {
    const base = oidcOrigin || portalOrigin;
    if (!base) return null;
    const target = new URL(raw, base);
    if (target.username || target.password || target.hash) return null;
    if (/%2f|%5c/i.test(target.pathname)) return null;
    if (
      oidcOrigin &&
      target.origin === new URL(oidcOrigin).origin &&
      /^\/interaction\/[A-Za-z0-9_-]+$/.test(target.pathname) &&
      !target.search
    )
      return target.href;
    // The CLI's device page (RFC 8628), optionally with the code it showed.
    if (
      oidcOrigin &&
      target.origin === new URL(oidcOrigin).origin &&
      target.pathname === "/device" &&
      [...target.searchParams.keys()].every((key) => key === "user_code" || key === "from") &&
      target.searchParams.getAll("from").length <= 1 &&
      (!target.searchParams.has("from") || target.searchParams.get("from") === "devices") &&
      target.searchParams.getAll("user_code").length <= 1 &&
      /^[A-Za-z0-9 -]{0,16}$/.test(target.searchParams.get("user_code") ?? "")
    )
      return target.href;
    if (
      samlOrigin &&
      target.origin === new URL(samlOrigin).origin &&
      /^\/sso\/[a-z][a-z0-9-]{2,63}$/.test(target.pathname) &&
      target.search.length <= 20_000
    ) {
      const allowed = new Set(["SAMLRequest", "SigAlg", "Signature", "RelayState"]);
      const entries = [...target.searchParams.keys()];
      if (
        entries.every((key) => allowed.has(key)) &&
        new Set(entries).size === entries.length &&
        ["SAMLRequest", "SigAlg", "Signature"].every((key) => target.searchParams.has(key))
      )
        return target.href;
    }
    if (
      portalOrigin &&
      target.origin === new URL(portalOrigin).origin &&
      target.pathname === "/api/v1/gateway/authorize"
    ) {
      const entries = [...target.searchParams.keys()];
      if (
        entries.length === 3 &&
        new Set(entries).size === 3 &&
        ["route", "returnTo", "state"].every((key) => target.searchParams.has(key)) &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          target.searchParams.get("route") ?? "",
        ) &&
        Boolean(target.searchParams.get("returnTo")) &&
        /^[A-Za-z0-9_-]{32,64}$/.test(target.searchParams.get("state") ?? "")
      )
        return target.href;
    }
    return null;
  } catch {
    return null;
  }
}

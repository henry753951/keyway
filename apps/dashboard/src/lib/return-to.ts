// Shared with the API, which re-validates the same continuation URLs (auth/destination).
import { safeReturnTo } from "../../../../packages/return-to.ts";

export { safeReturnTo };

/** A portable image serves the dashboard and issuer together unless explicitly split. */
export function dashboardContinuation(
  location: Pick<Location, "origin" | "search">,
  oidcOrigin?: string,
  samlOrigin?: string,
): string | null {
  const params = new URLSearchParams(location.search);
  if (params.getAll("returnTo").length !== 1) return null;
  const issuer = oidcOrigin || location.origin;
  return safeReturnTo(params.get("returnTo"), issuer, samlOrigin || issuer, location.origin);
}

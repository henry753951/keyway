import { createPrivateKey } from "node:crypto";
import { SignJWT } from "jose";
import { z } from "zod";
import type { InventoryConfig as Config } from "../../lib/config.ts";
import type { InventorySnapshot, Provider } from "./contracts.ts";

export class InventoryError extends Error {
  readonly code: string;
  readonly retryAfter: number;
  constructor(code: string, retryAfter = 300) {
    super(code);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function inventoryTarget(config: Config, _provider: Provider): string | null {
  return config.SYNC_GITHUB_ORG ?? null;
}
export function inventoryConfigured(config: Config, _provider: Provider): boolean {
  return Boolean(
    config.SYNC_GITHUB_ORG && config.SYNC_GITHUB_APP_ID && config.SYNC_GITHUB_INSTALLATION_ID,
  );
}

/**
 * Fixed provider origins, bounded bodies/deadlines, no redirects or provider error payloads.
 * `maxRequests` bounds one caller; a caller with its own shared budget may lift it.
 */
export function transport(
  origin: string,
  signal: AbortSignal,
  send: typeof fetch,
  maxRequests = 100,
) {
  let requests = 0;
  return async (
    path: string,
    token: string,
    body?: object,
    method = body ? "POST" : "GET",
    missing = false,
  ): Promise<unknown> => {
    if (++requests > maxRequests) throw new InventoryError("limit_exceeded", 900);
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new InventoryError("invalid_provider_response");
    let response: Response;
    try {
      response = await send(url, {
        method,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "User-Agent": "Keyway-Inventory",
          ...(origin === "https://api.github.com" ? { "X-GitHub-Api-Version": "2026-03-10" } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      // A caller's budget or rate-limit stop is kept as is; network failures are retryable.
      if (error instanceof InventoryError) throw error;
      throw new InventoryError("provider_unavailable");
    }
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (response.status === 404 && missing) {
      await response.body?.cancel();
      return null;
    }
    if (response.status === 204) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      const seconds = Number(response.headers.get("retry-after"));
      const reset = Number(response.headers.get("x-ratelimit-reset")) - Date.now() / 1000;
      const retry = Math.min(86_400, Math.max(60, seconds || reset || 300));
      await response.body?.cancel();
      if (
        response.status === 429 ||
        (response.status === 403 && (remaining === "0" || response.headers.has("retry-after")))
      )
        throw new InventoryError("rate_limited", retry);
      throw new InventoryError(
        response.status === 401
          ? "authentication_failed"
          : response.status === 403
            ? "permission_denied"
            : "provider_unavailable",
      );
    }
    const reader = response.body?.getReader();
    if (!reader) throw new InventoryError("invalid_provider_response");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > 2 * 1024 * 1024) throw new InventoryError("limit_exceeded", 900);
        chunks.push(part.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } catch (error) {
      if (error instanceof InventoryError) throw error;
      throw new InventoryError("invalid_provider_response");
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  };
}

const githubMember = z.object({
  id: z.number().int().positive().safe(),
  login: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/),
});
const githubTeam = z.object({ slug: z.string().min(1).max(100) });
export async function collectGithub(
  org: string,
  token: string,
  signal: AbortSignal,
  send = fetch,
  maxRequests = 100,
): Promise<InventorySnapshot> {
  const get = transport("https://api.github.com", signal, send, maxRequests);
  async function pages<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
    const result: T[] = [];
    for (let page = 1; page <= 50; page++) {
      const data = z
        .array(schema)
        .max(100)
        .parse(await get(`${path}?per_page=100&page=${page}`, token));
      result.push(...data);
      if (result.length > 5000) throw new InventoryError("limit_exceeded", 900);
      if (data.length < 100) return result;
    }
    throw new InventoryError("limit_exceeded", 900);
  }
  const members = new Map(
    (await pages(`/orgs/${org}/members`, githubMember)).map((member) => [
      String(member.id),
      {
        id: String(member.id),
        login: member.login,
        profileUrl: `https://github.com/${member.login}`,
        teams: [] as string[],
      },
    ]),
  );
  for (const team of await pages(`/orgs/${org}/teams`, githubTeam)) {
    for (const person of await pages(
      `/orgs/${org}/teams/${encodeURIComponent(team.slug)}/members`,
      githubMember,
    )) {
      const member = members.get(String(person.id));
      if (member && !member.teams.includes(team.slug)) member.teams.push(team.slug);
    }
  }
  return { members: [...members.values()].sort((a, b) => a.login.localeCompare(b.login)) };
}

/** Installation JWT and token are server-only; token permissions are narrowed to Members read. */
export async function collectInventory(
  config: Config,
  provider: Provider,
  signal: AbortSignal,
): Promise<InventorySnapshot> {
  try {
    if (!inventoryConfigured(config, provider)) throw new InventoryError("not_configured", 900);
    const token = await githubInstallationToken(config, signal);
    return await collectGithub(config.SYNC_GITHUB_ORG!, token, signal);
  } catch (error) {
    if (error instanceof InventoryError) throw error;
    throw new InventoryError("invalid_provider_response");
  }
}

/** App keys have no scheduled expiry; short-lived installation tokens are renewed per job. */
export async function githubInstallationToken(
  config: Config,
  signal: AbortSignal,
  permission: "read" | "write" = "read",
  send = fetch,
): Promise<string> {
  if (!config.SYNC_GITHUB_PRIVATE_KEY_PEM) throw new InventoryError("not_configured", 900);
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256" })
    .setIssuedAt(now - 60)
    .setExpirationTime(now + 540)
    .setIssuer(config.SYNC_GITHUB_APP_ID!)
    .sign(createPrivateKey(config.SYNC_GITHUB_PRIVATE_KEY_PEM.replaceAll("\\n", "\n")));
  const get = transport("https://api.github.com", signal, send);
  const installation = z
    .object({ account: z.object({ login: z.string() }), target_type: z.literal("Organization") })
    .parse(await get(`/app/installations/${config.SYNC_GITHUB_INSTALLATION_ID}`, jwt));
  if (installation.account.login.toLowerCase() !== config.SYNC_GITHUB_ORG?.toLowerCase())
    throw new InventoryError("account_mismatch");
  const grant = z
    .object({ token: z.string().min(1), permissions: z.record(z.string(), z.string()) })
    .parse(
      await get(`/app/installations/${config.SYNC_GITHUB_INSTALLATION_ID}/access_tokens`, jwt, {
        permissions: { members: permission },
      }),
    );
  if (
    grant.permissions.members !== permission ||
    Object.entries(grant.permissions).some(([key, value]) => key !== "members" && value !== "read")
  )
    throw new InventoryError("permission_denied");
  return grant.token;
}

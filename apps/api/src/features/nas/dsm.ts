import { request } from "node:https";
import { z } from "zod";
import type { Config } from "../../lib/config.ts";
import { NasError } from "./errors.ts";
import {
  caTrustOptions,
  connectPinned,
  dsmTarget,
  isTlsVerifyError,
  verifiedAgent,
  type NasTrust,
} from "./tls.ts";

export { NasError } from "./errors.ts";
export type DsmSession = { sid: string; synotoken?: string | undefined };

/**
 * The settings the NAS code runs with: the Config with the effective connection merged in
 * (settings.ts). `NAS_TRUST` is set by that merge; a plain Config falls back to NAS_API_CA_PEM.
 */
export type NasConfig = Config & { NAS_TRUST?: NasTrust | null };

export const nasConfigured = (config: Config) => Boolean(config.NAS_API_ORIGIN);

/** How the DSM certificate is trusted; null when no connection is configured. */
export function nasTrust(config: NasConfig): NasTrust | null {
  if (config.NAS_TRUST !== undefined) return config.NAS_TRUST;
  return config.NAS_API_CA_PEM
    ? {
        mode: "ca",
        caPem: config.NAS_API_CA_PEM.replaceAll("\\n", "\n"),
        serverName: config.NAS_API_SERVERNAME,
      }
    : null;
}

const responseSchema = z.object({
  success: z.boolean(),
  data: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional(),
});

/** DSM Core APIs are versioned installed interfaces, not a general-purpose proxy. */
export async function dsmRequest(
  config: NasConfig,
  api: string,
  method: string,
  params: Record<string, unknown> = {},
  session?: DsmSession,
): Promise<unknown> {
  const trust = nasTrust(config);
  if (!nasConfigured(config) || !trust) throw new NasError("nas_not_configured");
  const form = new URLSearchParams({ api, method, version: api === "SYNO.API.Auth" ? "7" : "1" });
  const url = new URL(
    api === "SYNO.API.Auth" ? "/webapi/auth.cgi" : "/webapi/entry.cgi",
    config.NAS_API_ORIGIN,
  );
  for (const [key, value] of Object.entries(params))
    form.set(key, typeof value === "string" ? value : JSON.stringify(value));
  const body = form.toString();
  try {
    const target = await dsmTarget(url);
    // A pinned certificate is verified before this request writes anything; see connectPinned.
    const transport =
      trust.mode === "pinned"
        ? { agent: verifiedAgent(await connectPinned(target, trust.sha256)) }
        : caTrustOptions(trust, target);
    const payload = await new Promise<unknown>((resolve, reject) => {
      const req = request(
        {
          host: target.address,
          port: target.port,
          method: "POST",
          path: `${url.pathname}${url.search}`,
          ...transport,
          headers: {
            host: target.host,
            // DSM Core authenticates before parsing POST fields. Keep credentials out of URLs.
            ...(session ? { cookie: "id=" + session.sid } : {}),
            ...(session?.synotoken ? { "X-SYNO-TOKEN": session.synotoken } : {}),
            "content-type": "application/x-www-form-urlencoded",
            "content-length": Buffer.byteLength(body),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 1024 * 1024) req.destroy(new NasError("nas_response_limit"));
            else chunks.push(chunk);
          });
          res.on("error", reject);
          res.on("end", () => {
            if (res.statusCode !== 200) return reject(new NasError("nas_unavailable"));
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch {
              reject(new NasError("nas_invalid_response"));
            }
          });
        },
      );
      const deadline = setTimeout(() => req.destroy(new NasError("nas_timeout")), 10000);
      req.on("close", () => clearTimeout(deadline));
      req.on("error", reject);
      req.end(body);
    });
    const result = responseSchema.parse(payload);
    if (!result.success) throw new NasError(`nas_api_${result.error?.code ?? "failure"}`);
    return result.data;
  } catch (error) {
    if (error instanceof NasError) throw error;
    // A certificate the pin or CA does not accept is reported as such; nothing else about the
    // failure (upstream text, request bodies, passwords, SID) reaches logs or responses.
    if (isTlsVerifyError(error))
      throw new NasError(
        trust.mode === "pinned" ? "nas_certificate_changed" : "nas_certificate_untrusted",
      );
    throw new NasError("nas_unavailable");
  }
}

export async function dsmSignIn(config: NasConfig): Promise<DsmSession> {
  return z.object({ sid: z.string().min(1), synotoken: z.string().optional() }).parse(
    await dsmRequest(config, "SYNO.API.Auth", "login", {
      account: config.NAS_API_USERNAME,
      passwd: config.NAS_API_PASSWORD,
      session: "Keyway",
      format: "sid",
      enable_syno_token: "yes",
    }),
  );
}

export async function dsmSignOut(config: NasConfig, session: DsmSession): Promise<void> {
  await dsmRequest(config, "SYNO.API.Auth", "logout", { session: "Keyway" }, session).catch(
    () => {},
  );
}

export async function withDsm<T>(
  config: NasConfig,
  action: (session: DsmSession) => Promise<T>,
): Promise<T> {
  const session = await dsmSignIn(config);
  try {
    return await action(session);
  } finally {
    await dsmSignOut(config, session);
  }
}

export const dsmUserSchema = z.object({
  name: z.string(),
  uid: z.number().int(),
  description: z.string(),
  expired: z.string(),
  email: z.string().optional(),
});
export async function dsmUser(config: NasConfig, sid: DsmSession, username: string) {
  const result = await dsmRequest(
    config,
    "SYNO.Core.User",
    "get",
    { name: username, additional: ["description", "expired", "email"] },
    sid,
  );
  return z.object({ users: z.array(dsmUserSchema).length(1) }).parse(result).users[0]!;
}

/** Whether `username` is in `group` (ingroup: direct members of that group). */
export async function dsmInGroup(
  config: NasConfig,
  sid: DsmSession,
  group: string,
  username: string,
): Promise<boolean> {
  const result = await dsmRequest(
    config,
    "SYNO.Core.Group.Member",
    "list",
    { group, ingroup: true, offset: 0, limit: -1 },
    sid,
  );
  return z
    .object({ users: z.array(z.object({ name: z.string() })) })
    .parse(result)
    .users.some((user) => user.name === username);
}

/** Whether a local DSM group exists (names compare case-insensitively, as DSM's do). */
export async function dsmGroupExists(
  config: NasConfig,
  sid: DsmSession,
  group: string,
): Promise<boolean> {
  const result = await dsmRequest(config, "SYNO.Core.Group", "list", { offset: 0, limit: -1 }, sid);
  const names = z.object({ groups: z.array(z.object({ name: z.string() })) }).parse(result).groups;
  return names.some((entry) => entry.name.toLowerCase() === group.toLowerCase());
}

/** Creates a local DSM group when it is missing; returns whether it was created. */
export async function dsmEnsureGroup(
  config: NasConfig,
  sid: DsmSession,
  group: string,
): Promise<boolean> {
  if (await dsmGroupExists(config, sid, group)) return false;
  await dsmRequest(
    config,
    "SYNO.Core.Group",
    "create",
    { name: group, description: "Managed by Keyway" },
    sid,
  );
  return true;
}

export async function passwordStrength(config: NasConfig, sid: DsmSession, password: string) {
  return z
    .object({ score: z.number().int().min(0).max(4), entropy: z.number().nonnegative() })
    .parse(await dsmRequest(config, "SYNO.Core.User.PasswordMeter", "evaluate", { password }, sid));
}

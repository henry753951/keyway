import { hostname } from "node:os";
import { z } from "zod";
import { CUSTOM_HOST } from "./gateway-config.ts";

/** The gateway agent's environment. */
export const agentSettingsSchema = z.object({
  /** The API as the agent reaches it (private network). */
  KEYWAY_INTERNAL_URL: z.url(),
  /** Where browsers sign in (the gateway redirects there). */
  KEYWAY_PUBLIC_ORIGIN: z.url(),
  GATEWAY_AGENT_TOKEN: z.string().min(32),
  GATEWAY_CONFIG_PUBLIC_KEY: z.string().min(40),
  GATEWAY_DYNAMIC_FILE: z.string().default("/etc/traefik/dynamic/apps.yaml"),
  GATEWAY_STATE_DIR: z.string().default("/var/lib/gateway-agent"),
  GATEWAY_AGENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/)
    .default(hostname().slice(0, 64)),
  /** Heartbeat: report, certificate and ingress checks. Changes arrive on the stream at once. */
  GATEWAY_POLL_SECONDS: z.coerce.number().int().min(5).max(600).default(15),
  GATEWAY_MAINTENANCE_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  // Loopback by default; a separate deployment binds its private address.
  GATEWAY_MAINTENANCE_BIND: z.string().default("127.0.0.1"),
  GATEWAY_MAINTENANCE_URL: z.url().optional(),
  /** Access check and sign-in callback, with a configurable local or private-Service URL. */
  GATEWAY_AUTH_PORT: z.coerce.number().int().min(1).max(65535).default(8082),
  GATEWAY_AUTH_URL: z.url().optional(),
  GATEWAY_WAN_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /** WAN certificates by exact hostname for resolvers using HTTP-01 or TLS-ALPN. INTERNAL uses operator certificates. */
  GATEWAY_TLS_MODE: z.enum(["wildcard", "per-host"]).default("wildcard"),
  /** Pin the signed infrastructure zone and restrict it to administrator sessions. */
  GATEWAY_ADMIN_SUFFIX: z.string().trim().toLowerCase().max(200).regex(CUSTOM_HOST).optional(),
  GATEWAY_CERT_RESOLVER: z.string().default("letsencrypt"),
  /** The release of this image (set at build); reported so administrators see which release each agent runs. */
  KEYWAY_VERSION: z
    .string()
    .regex(/^[A-Za-z0-9._+-]{1,40}$/)
    .optional()
    .catch(undefined),
  /** Traefik's local or shared-Service TLS entrypoint for certificate expiry. */
  GATEWAY_TLS_PROBE: z
    .string()
    .regex(/^[A-Za-z0-9.-]+:\d{1,5}$/)
    .default("127.0.0.1:8443"),
  GATEWAY_BLOCKED_CIDRS: z.string().optional(),
  /** Approved headless Service selecting every shared ingress pod, including unready pods. */
  GATEWAY_INGRESS_POD_HOST: z.hostname().optional(),
  /** Traefik entry points for INTERNAL and WAN routes. */
  GATEWAY_ENTRYPOINT_INTERNAL: z.string().default("websecure"),
  GATEWAY_ENTRYPOINT_WAN: z.string().default("websecure"),
});
export type AgentSettings = z.infer<typeof agentSettingsSchema>;

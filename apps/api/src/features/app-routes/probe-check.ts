import { randomBytes, createHash } from "node:crypto";
import { request, type IncomingMessage } from "node:http";
import { connect as tcpConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import { z } from "zod";

/**
 * Reachability probes, as the gateway agent runs them. The API validates the target like a
 * route upstream and queues it; the agent checks the hard blocks again, then connects with
 * strict timeouts. Results are fixed codes only: no upstream bodies, headers or error text
 * leave the agent, redirects are never followed and no user credential is ever sent.
 */

/** Request path: RFC 3986 path and query characters only, so it is safe on a request line. */
export const PROBE_PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/;

/** A queued probe as the API hands it to the agent. */
export const probeJobSchema = z
  .object({
    id: z.uuid(),
    seq: z.number().int().positive(),
    scheme: z.enum(["http", "https"]),
    host: z.string().min(2).max(45),
    port: z.number().int().min(1).max(65535),
    insecure: z.boolean(),
    path: z.string().max(256).regex(PROBE_PATH),
    websocket: z.boolean(),
  })
  .strict();
export type ProbeJob = z.infer<typeof probeJobSchema>;

/** The `probes` field of a gateway-agent stream reply: probes newer than the agent's cursor. */
export const probeBatchSchema = z
  .object({ probes: z.array(probeJobSchema).max(64), cursor: z.number().int().min(0) })
  .strict();

export const TCP_CODES = ["ok", "refused", "timeout", "unreachable", "error"] as const;
export const TLS_CODES = ["ok", "invalid"] as const;
export const WEBSOCKET_CODES = ["ok", "rejected", "not_tested"] as const;

export const probeOutcomeSchema = z
  .object({
    tcp: z.enum(TCP_CODES),
    http: z
      .object({ status: z.number().int().min(100).max(599) })
      .strict()
      .nullable(),
    tls: z.enum(TLS_CODES).nullable(),
    websocket: z.enum(WEBSOCKET_CODES).nullable(),
    latencyMs: z.number().int().min(0).max(60_000).nullable(),
  })
  .strict();
export type ProbeOutcome = z.infer<typeof probeOutcomeSchema>;

/** What the agent posts back for one probe. */
export const probeReportSchema = probeOutcomeSchema
  .extend({ agentId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/), probeId: z.uuid() })
  .strict();

export type ProbeTimeouts = { tcpMs: number; httpMs: number; websocketMs: number };
export const PROBE_TIMEOUTS: ProbeTimeouts = { tcpMs: 3000, httpMs: 5000, websocketMs: 5000 };
/** Response headers beyond this fail the request. The body is never read at all. */
const MAX_HEADER_BYTES = 16_384;

type TcpCode = (typeof TCP_CODES)[number];

function tcpCode(error: unknown): TcpCode {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "ECONNREFUSED" || code === "ECONNRESET") return "refused";
  if (code === "ETIMEDOUT") return "timeout";
  if (
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    code === "EHOSTDOWN" ||
    code === "ENETDOWN" ||
    code === "EADDRNOTAVAIL"
  )
    return "unreachable";
  return "error";
}

/** A plain TCP connection within `timeoutMs`, or why there is none. */
function openTcp(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<{ socket: Socket } | { failed: TcpCode }> {
  return new Promise((resolve) => {
    const socket = tcpConnect({ host, port, noDelay: true });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve({ failed: "timeout" });
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.removeAllListeners("error");
      socket.on("error", () => {});
      resolve({ socket });
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ failed: tcpCode(error) });
    });
  });
}

/**
 * TLS over a connected socket. The handshake always completes so the result can say whether
 * the certificate would be trusted (chain and IP identity) without trusting it.
 */
function startTls(
  socket: Socket,
  host: string,
  timeoutMs: number,
): Promise<{ socket: TLSSocket; trusted: boolean } | null> {
  return new Promise((resolve) => {
    const secure = tlsConnect({
      socket,
      host,
      // SNI is not sent for an IP literal; identity is checked against IP SANs.
      rejectUnauthorized: false,
      ALPNProtocols: ["http/1.1"],
    });
    const timer = setTimeout(() => {
      secure.destroy();
      resolve(null);
    }, timeoutMs);
    secure.once("secureConnect", () => {
      clearTimeout(timer);
      secure.removeAllListeners("error");
      secure.on("error", () => {});
      resolve({ socket: secure, trusted: secure.authorized });
    });
    secure.once("error", () => {
      clearTimeout(timer);
      secure.destroy();
      resolve({ socket: secure, trusted: false });
    });
  });
}

const hostHeader = (job: ProbeJob) => {
  const name = isIP(job.host) === 6 ? `[${job.host}]` : job.host;
  const standard = job.scheme === "https" ? 443 : 80;
  return job.port === standard ? name : `${name}:${job.port}`;
};

type Connection = { socket: Socket; tls: "ok" | "invalid" | null; usable: boolean };

/** A connection ready for one HTTP request: TCP, then TLS for https upstreams. */
async function openConnection(job: ProbeJob, deadline: number): Promise<Connection | null> {
  const tcp = await openTcp(job.host, job.port, Math.max(1, deadline - Date.now()));
  if ("failed" in tcp) return null;
  if (job.scheme === "http") return { socket: tcp.socket, tls: null, usable: true };
  const secured = await startTls(tcp.socket, job.host, Math.max(1, deadline - Date.now()));
  if (!secured) {
    tcp.socket.destroy();
    return null;
  }
  if (secured.socket.destroyed) return { socket: secured.socket, tls: "invalid", usable: false };
  const tls = secured.trusted ? "ok" : "invalid";
  // An untrusted certificate is used only when the upstream is marked insecure, as at Traefik.
  return { socket: secured.socket, tls, usable: tls === "ok" || job.insecure };
}

/**
 * One request over `connection`, with only fixed, credential-free headers. Resolves with the
 * response status (101 included) and the upgrade's accept header, never the body.
 */
function exchange(
  job: ProbeJob,
  connection: Connection,
  headers: Record<string, string>,
  deadline: number,
): Promise<{ status: number; accept: string | null } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { status: number; accept: string | null } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      connection.socket.destroy();
      resolve(value);
    };
    const outgoing = request({
      method: "GET",
      path: job.path,
      headers: { host: hostHeader(job), "user-agent": "Keyway-Gateway-Probe/1", ...headers },
      // Never an agent (which would ignore createConnection and dial `host` itself); the
      // target is repeated so even that fallback could only reach the validated upstream.
      host: job.host,
      port: job.port,
      createConnection: () => connection.socket,
      maxHeaderSize: MAX_HEADER_BYTES,
    });
    const timer = setTimeout(
      () => {
        outgoing.destroy();
        finish(null);
      },
      Math.max(1, deadline - Date.now()),
    );
    const answer = (response: IncomingMessage) => {
      const accept = response.headers["sec-websocket-accept"];
      finish({
        status: response.statusCode ?? 0,
        accept: typeof accept === "string" ? accept : null,
      });
      response.destroy();
    };
    outgoing.once("response", answer);
    outgoing.once("upgrade", (response) => answer(response));
    outgoing.once("error", () => finish(null));
    outgoing.end();
  });
}

const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/**
 * TCP connect (3 s), then one GET of the path (5 s, redirects reported, never followed), then
 * when asked an HTTP/1.1 WebSocket upgrade expecting 101 (5 s). Never throws.
 */
export async function runProbe(
  job: ProbeJob,
  timeouts: ProbeTimeouts = PROBE_TIMEOUTS,
): Promise<ProbeOutcome> {
  const started = performance.now();
  const tcp = await openTcp(job.host, job.port, timeouts.tcpMs);
  if ("failed" in tcp)
    return {
      tcp: tcp.failed,
      http: null,
      tls: null,
      websocket: job.websocket ? "not_tested" : null,
      latencyMs: null,
    };
  const latencyMs = Math.min(60_000, Math.round(performance.now() - started));
  tcp.socket.destroy();

  const httpDeadline = Date.now() + timeouts.httpMs;
  const connection = await openConnection(job, httpDeadline);
  let http: ProbeOutcome["http"] = null;
  let tls: ProbeOutcome["tls"] = job.scheme === "https" ? (connection?.tls ?? null) : null;
  if (connection?.usable) {
    const reply = await exchange(
      job,
      connection,
      { accept: "*/*", connection: "close" },
      httpDeadline,
    );
    if (reply && reply.status >= 100 && reply.status <= 599) http = { status: reply.status };
  } else connection?.socket.destroy();

  let websocket: ProbeOutcome["websocket"] = null;
  if (job.websocket) {
    // Not attempted over a connection the gateway itself would refuse.
    if (job.scheme === "https" && tls !== "ok" && !job.insecure) websocket = "not_tested";
    else {
      const deadline = Date.now() + timeouts.websocketMs;
      const upgrade = await openConnection(job, deadline);
      if (!upgrade?.usable) {
        upgrade?.socket.destroy();
        websocket = "rejected";
      } else {
        tls ??= upgrade.tls;
        const key = randomBytes(16).toString("base64");
        const reply = await exchange(
          job,
          upgrade,
          {
            connection: "Upgrade",
            upgrade: "websocket",
            "sec-websocket-version": "13",
            "sec-websocket-key": key,
          },
          deadline,
        );
        const expected = createHash("sha1")
          .update(key + WEBSOCKET_GUID)
          .digest("base64");
        websocket = reply?.status === 101 && reply.accept === expected ? "ok" : "rejected";
      }
    }
  }
  return { tcp: "ok", http, tls, websocket, latencyMs };
}

/** The result when the agent itself refuses the target. */
export const refusedOutcome = (job: ProbeJob): ProbeOutcome => ({
  tcp: "error",
  http: null,
  tls: null,
  websocket: job.websocket ? "not_tested" : null,
  latencyMs: null,
});

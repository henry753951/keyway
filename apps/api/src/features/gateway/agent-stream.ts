import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Config } from "../../lib/config.ts";
import type { ChangeSource } from "../../lib/change-listener.ts";
import type { Db } from "../../lib/db.ts";
import { agentVersionSchema } from "../app-routes/contracts.ts";
import { dispatchableProbes, latestProbeSeq } from "../app-routes/probe.ts";
import type { ProbeJob } from "../app-routes/probe-check.ts";
import { activeIdentityKey } from "./identity-keys.ts";
import type { AccessContent, AccessDeltas, SignedDelta } from "./access-state.ts";
import { GenerationWatcher, type SignedSnapshot, type SignedStream } from "./signed-stream.ts";

/** How long one stream request waits for something to change. */
export const STREAM_WAIT_MS = 25_000;
const AGENT_ID = /^[A-Za-z0-9._-]{1,64}$/;

export type StreamAck = {
  appliedVersion: number | null;
  accessGeneration: number | null;
  /** From agents since v0.1.85; left as stored when absent. */
  agentVersion?: string;
};
export type StreamReply = {
  config?: { version: number; body: string; signature: string };
  access?: SignedSnapshot | SignedDelta;
  probes?: { probes: ProbeJob[]; cursor: number };
};

/**
 * Writes the acks agents send on every stream request, at most once per `gapMs` per agent: an
 * ack that arrives sooner is held and the newest one is written when the gap ends. Per process,
 * so with several API replicas the bound is per replica.
 */
export class AckWriter {
  private readonly write: (agentId: string, ack: StreamAck) => Promise<void>;
  private readonly gapMs: number;
  private readonly now: () => number;
  private readonly lastWrite = new Map<string, number>();
  private readonly held = new Map<string, StreamAck>();
  constructor(
    write: (agentId: string, ack: StreamAck) => Promise<void>,
    gapMs = 1000,
    now = Date.now,
  ) {
    this.write = write;
    this.gapMs = gapMs;
    this.now = now;
  }
  record(agentId: string, ack: StreamAck): void {
    if (this.held.has(agentId)) {
      this.held.set(agentId, ack);
      return;
    }
    const wait = (this.lastWrite.get(agentId) ?? -Infinity) + this.gapMs - this.now();
    if (wait <= 0) return this.flush(agentId, ack);
    this.held.set(agentId, ack);
    setTimeout(() => {
      const newest = this.held.get(agentId);
      this.held.delete(agentId);
      if (newest) this.flush(agentId, newest);
    }, wait).unref();
  }
  private flush(agentId: string, ack: StreamAck) {
    const now = this.now();
    this.lastWrite.set(agentId, now);
    // Bounded: agents are few, and an entry older than the gap no longer limits anything.
    if (this.lastWrite.size > 1000)
      for (const [id, at] of this.lastWrite) if (now - at > this.gapMs) this.lastWrite.delete(id);
    // An ack is a hint for status pages; a lost one is replaced by the next request.
    void this.write(agentId, ack).catch(() => undefined);
  }
}

const versionNumber = (raw: string | undefined, digits: number) =>
  raw !== undefined && new RegExp(`^\\d{1,${digits}}$`).test(raw) ? Number(raw) : null;

/** `version=v1.0.0` from the stream query; anything malformed is left out. */
export function agentSays(version: string | undefined): Pick<StreamAck, "agentVersion"> {
  return version !== undefined && agentVersionSchema.safeParse(version).success
    ? { agentVersion: version }
    : {};
}

/**
 * `GET /api/v1/gateway-agent/stream?agent=&config=&access=&digest=&probe=&version=`:
 * what an agent
 * needs, as soon as there is anything (waits up to 25 s, then 204).
 *
 * - `config`: the applied configuration version. The latest version comes back when it differs
 *   (an older latest, after a restore, too: the agent refuses it as a rollback), unless it is
 *   `seen`: the version the agent received last and could not apply.
 * - `access`, `digest`: the access generation held and its content digest. A newer generation,
 *   or the same one with another digest, comes back signed. Without `access` the current state
 *   is always sent: that is how an agent renews its copy's age.
 * - `delta=1`: the agent applies deltas; a newer generation then comes back as a signed delta
 *   from the one it holds when this process still has that snapshot. `renew=1` asks for a
 *   (possibly empty) delta at once, which renews the copy's age without a full snapshot.
 * - `probe`: reachability probes queued after this cursor.
 *
 * The query is also the agent's ack, written to its report row (at most once a second), with
 * the release it runs (`version`).
 */
export function registerAgentStream(
  app: OpenAPIHono,
  config: Config,
  db: Db,
  deps: {
    access: SignedStream<AccessContent>;
    deltas: AccessDeltas;
    probeWatcher: GenerationWatcher;
    agentAllowed: (c: Context) => boolean;
    changes?: ChangeSource;
  },
): void {
  const latestVersion = async () =>
    (
      await db.gatewayConfigVersion.findFirst({
        orderBy: { version: "desc" },
        select: { version: true },
      })
    )?.version ?? 0;
  const configWatcher = new GenerationWatcher(
    latestVersion,
    undefined,
    deps.changes && { changes: deps.changes, topic: "config" },
  );
  const acks = new AckWriter(async (agentId, ack) => {
    const data = {
      appliedVersion: ack.appliedVersion,
      accessGeneration: ack.accessGeneration === null ? null : BigInt(ack.accessGeneration),
      ...(ack.agentVersion !== undefined && { agentVersion: ack.agentVersion }),
      lastSeenAt: new Date(),
    };
    await db.gatewayAgentReport.upsert({
      where: { agentId },
      create: { agentId, ...data },
      update: data,
    });
  });

  app.get("/api/v1/gateway-agent/stream", async (c) => {
    if (!deps.agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
    c.header("Cache-Control", "no-store");
    const appliedVersion = versionNumber(c.req.query("config"), 9);
    // The newest version the agent received but could not apply (refused, or an older one).
    const seenVersion = versionNumber(c.req.query("seen"), 9);
    const heldGeneration = versionNumber(c.req.query("access"), 15);
    const rawDigest = c.req.query("digest");
    const digest = rawDigest && /^[0-9a-f]{64}$/.test(rawDigest) ? rawDigest : null;
    const cursor = versionNumber(c.req.query("probe"), 15);
    const wantsDeltas = c.req.query("delta") === "1";
    const renew = wantsDeltas && c.req.query("renew") === "1";
    const agentId = c.req.query("agent");
    if (agentId !== undefined && !AGENT_ID.test(agentId))
      return c.json({ error: "invalid_request" }, 400);
    if (agentId)
      acks.record(agentId, {
        appliedVersion,
        accessGeneration: heldGeneration,
        ...agentSays(c.req.query("version")),
      });
    // Checked (and rotated when due) first, so a rotation is part of the generation read next.
    await activeIdentityKey(db, config.GATEWAY_AGENT_TOKEN!);

    const look = async () => {
      const reply: StreamReply = {};
      const [version, generation] = await Promise.all([latestVersion(), deps.access.generation()]);
      if (version && version !== appliedVersion && version !== seenVersion) {
        const latest = await db.gatewayConfigVersion.findUnique({ where: { version } });
        if (latest) reply.config = { version, body: latest.body, signature: latest.signature };
      }
      const held =
        wantsDeltas && heldGeneration !== null && digest !== null
          ? { generation: heldGeneration, digest }
          : null;
      if (held && (generation > held.generation || renew))
        reply.access =
          (await deps.deltas.from(held, generation)) ?? (await deps.access.signed(generation));
      else if (heldGeneration === null || generation > heldGeneration)
        reply.access = await deps.access.signed(generation);
      else if (
        generation === heldGeneration &&
        digest !== null &&
        (await deps.access.snapshot(generation)).digest !== digest
      )
        // Same number, other content: this agent's copy came from somewhere else. Replace it.
        reply.access = await deps.access.signed(generation);
      let newestProbe = 0;
      if (cursor !== null) {
        // Read the newest sequence first: a probe queued after this read wakes the wait.
        newestProbe = await latestProbeSeq(db);
        const probes = await dispatchableProbes(db, cursor);
        if (probes.length) reply.probes = { probes, cursor: probes.at(-1)!.seq };
      }
      return { reply, version, generation, newestProbe };
    };
    const filled = (reply: StreamReply) => Boolean(reply.config || reply.access || reply.probes);

    const first = await look();
    if (filled(first.reply)) return c.json(first.reply, 200);
    const done = new AbortController();
    const signal = AbortSignal.any([c.req.raw.signal, done.signal]);
    try {
      await Promise.race([
        deps.access.wait(first.generation, STREAM_WAIT_MS, signal),
        configWatcher.wait(first.version, STREAM_WAIT_MS, signal),
        ...(cursor !== null
          ? [deps.probeWatcher.wait(first.newestProbe, STREAM_WAIT_MS, signal)]
          : []),
      ]);
    } finally {
      done.abort();
    }
    if (c.req.raw.signal.aborted) return c.body(null, 204);
    const second = await look();
    return filled(second.reply) ? c.json(second.reply, 200) : c.body(null, 204);
  });
}

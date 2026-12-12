import pg from "pg";
import type { JobLocks } from "./schedule.ts";

/** The channel the gateway triggers notify on; the payload is a topic name, never data. */
export const GATEWAY_CHANNEL = "keyway_gateway";

/** What a generation watcher needs from a listener. */
export type ChangeSource = {
  /** True while the LISTEN connection is up, so notifications can be trusted to arrive. */
  readonly listening: boolean;
  /**
   * Calls `wake` on every notification for `topic`, and whenever the connection comes or goes:
   * a notification may have been missed then, and the watcher's poll interval changes.
   */
  subscribe(topic: string, wake: () => void): () => void;
};

type ListenerOptions = {
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** A dead TCP peer can look connected for minutes; a failed round trip ends it sooner. */
  heartbeatMs?: number;
  log?: (line: string) => void;
};

/**
 * One LISTEN connection per process, outside Prisma's pool (a pooled connection would be handed
 * to queries and lose the LISTEN). Each replica listens on its own, so every replica wakes.
 * It reconnects with backoff; while it is down, watchers fall back to polling.
 *
 * The same session holds the background jobs' advisory locks (`JobLocks`): they need a session
 * that stays put, and they end with it, so a replica that dies or loses the connection frees
 * its jobs for the others.
 */
export class ChangeListener implements ChangeSource, JobLocks {
  private readonly url: string;
  private readonly channels: readonly string[];
  private readonly options: Required<ListenerOptions>;
  /** Per channel, the wake-ups of each topic. */
  private readonly subscribers = new Map<string, Map<string, Set<() => void>>>();
  /** Advisory locks this session holds (cleared when the session ends: the server frees them). */
  private readonly held = new Set<string>();
  private client: pg.Client | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private backoffMs: number;
  private stopped = true;
  private up = false;
  private warned = false;
  constructor(
    url: string,
    channels: string | readonly string[] = GATEWAY_CHANNEL,
    options: ListenerOptions = {},
  ) {
    this.url = url;
    this.channels = typeof channels === "string" ? [channels] : channels;
    this.options = {
      minBackoffMs: 500,
      maxBackoffMs: 30_000,
      heartbeatMs: 30_000,
      log: (line) => process.stderr.write(`${line}\n`),
      ...options,
    };
    this.backoffMs = this.options.minBackoffMs;
  }
  get listening(): boolean {
    return this.up;
  }
  /** The gateway channel's watchers (`ChangeSource`); see `changes` for another channel. */
  subscribe(topic: string, wake: () => void): () => void {
    return this.subscribeOn(GATEWAY_CHANNEL, topic, wake);
  }
  /** One channel as a `ChangeSource`, sharing this listener's connection. */
  changes(channel: string): ChangeSource {
    return new ChannelView(this, channel);
  }
  /** Whether this process holds `key` now (taking it when free); see `JobLocks`. */
  async hold(key: string): Promise<boolean | null> {
    const client = this.client;
    if (!client || !this.up) return null;
    if (this.held.has(key)) return true;
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked",
        [key],
      );
      // Taken on a session that has since ended: nothing is held.
      if (this.client !== client) return null;
      if (rows[0]?.locked) this.held.add(key);
      return rows[0]?.locked ?? null;
    } catch {
      return null;
    }
  }
  async release(key: string): Promise<void> {
    const client = this.client;
    if (!client || !this.held.delete(key)) return;
    await client
      .query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [key])
      .catch(() => undefined);
  }
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    await this.drop();
  }
  /** Used by `ChannelView`; `subscribe` is this for the gateway channel. */
  subscribeOn(channel: string, topic: string, wake: () => void): () => void {
    const topics = this.subscribers.get(channel) ?? new Map<string, Set<() => void>>();
    const set = topics.get(topic) ?? new Set<() => void>();
    set.add(wake);
    topics.set(topic, set);
    this.subscribers.set(channel, topics);
    return () => set.delete(wake);
  }
  private async connect() {
    this.retry = null;
    if (this.stopped) return;
    const client = new pg.Client({
      connectionString: this.url,
      keepAlive: true,
      query_timeout: 10_000,
      application_name: "keyway-change-listener",
    });
    this.client = client;
    client.on("notification", (message) => {
      if (this.channels.includes(message.channel) && message.payload)
        this.dispatch(message.channel, message.payload);
    });
    client.on("error", (error) => this.lost(client, error));
    client.on("end", () => this.lost(client, new Error("connection ended")));
    try {
      await client.connect();
      for (const channel of this.channels)
        await client.query(`LISTEN ${pg.escapeIdentifier(channel)}`);
    } catch (error) {
      this.lost(client, error);
      return;
    }
    if (this.client !== client || this.stopped) return;
    this.up = true;
    this.backoffMs = this.options.minBackoffMs;
    if (this.warned) this.options.log("Change listener is back; agents wake on notifications.");
    this.warned = false;
    this.heartbeat = setInterval(() => {
      client.query("SELECT 1").catch((error: unknown) => this.lost(client, error));
    }, this.options.heartbeatMs);
    this.heartbeat.unref();
    this.wakeAll();
  }
  private lost(client: pg.Client, error: unknown) {
    if (this.client !== client) return;
    const wasUp = this.up;
    void this.drop();
    if (this.stopped) return;
    if (!this.warned)
      this.options.log(
        `Change listener lost its connection (${error instanceof Error ? error.message : String(error)}); polling until it is back.`,
      );
    this.warned = true;
    const delay = this.backoffMs * (0.75 + Math.random() * 0.5);
    this.backoffMs = Math.min(this.backoffMs * 2, this.options.maxBackoffMs);
    this.retry = setTimeout(() => void this.connect(), delay);
    this.retry.unref();
    if (wasUp) this.wakeAll();
  }
  private async drop() {
    const client = this.client;
    this.client = null;
    this.up = false;
    this.held.clear();
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (!client) return;
    client.removeAllListeners("notification");
    // `end` can still emit errors on a broken socket; nothing is listening for them otherwise.
    client.removeAllListeners("error");
    client.removeAllListeners("end");
    client.on("error", () => undefined);
    await client.end().catch(() => undefined);
  }
  private dispatch(channel: string, topic: string) {
    for (const wake of this.subscribers.get(channel)?.get(topic) ?? []) wake();
  }
  private wakeAll() {
    for (const topics of this.subscribers.values())
      for (const set of topics.values()) for (const wake of set) wake();
  }
}

/** One channel of a listener, as the watchers see it. */
class ChannelView implements ChangeSource {
  private readonly listener: ChangeListener;
  private readonly channel: string;
  constructor(listener: ChangeListener, channel: string) {
    this.listener = listener;
    this.channel = channel;
  }
  get listening(): boolean {
    return this.listener.listening;
  }
  subscribe(topic: string, wake: () => void): () => void {
    return this.listener.subscribeOn(this.channel, topic, wake);
  }
}

import { createHash } from "node:crypto";
import type { ChangeSource } from "../../lib/change-listener.ts";
import { canonicalJson } from "../app-routes/gateway-config.ts";

/**
 * A signed, generation-numbered state that agents follow over a long poll. The gateway's
 * access state is one; nothing here knows what the content is.
 */

/** How often a waiting process reads a generation counter when nothing notifies it. */
export const POLL_MS = 200;
/** The safety read while notifications arrive: a missed one still converges this fast. */
export const FALLBACK_POLL_MS = 5_000;

type Waiter = { resolve: (generation: number) => void; reject: (error: unknown) => void };

/** Notifications that make a watcher read at once; `topic` is the trigger's payload. */
export type WakeOn = { changes: ChangeSource; topic: string; fallbackMs?: number };

/**
 * One reader of a generation counter for every waiting request in this process. It reads only
 * while at least one request waits: at once when a notification arrives, otherwise every
 * `fallbackMs` while the listener is up and every `pollMs` while it is not.
 */
export class GenerationWatcher {
  private readonly waiters = new Set<Waiter>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private reading = false;
  /** A notification arrived that no completed read has seen yet. */
  private pending = false;
  private readonly read: () => Promise<number>;
  private readonly pollMs: number;
  private readonly wakeOn: WakeOn | null;
  constructor(read: () => Promise<number>, pollMs = POLL_MS, wakeOn?: WakeOn) {
    this.read = read;
    this.pollMs = pollMs;
    this.wakeOn = wakeOn ?? null;
    wakeOn?.changes.subscribe(wakeOn.topic, () => this.wake());
  }
  get waiting(): number {
    return this.waiters.size;
  }
  /** The first generation above `after`, or the latest one seen when time runs out. */
  wait(after: number, timeoutMs: number, signal?: AbortSignal): Promise<number> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return resolve(after);
      let latest = after;
      const finish = (settle: () => void) => {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
        this.waiters.delete(waiter);
        if (!this.waiters.size && this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        settle();
      };
      const waiter: Waiter = {
        resolve: (generation) => {
          latest = generation;
          if (generation > after) finish(() => resolve(generation));
        },
        reject: (error) => finish(() => reject(error)),
      };
      const timeout = setTimeout(() => finish(() => resolve(latest)), timeoutMs);
      const abort = () => finish(() => resolve(latest));
      signal?.addEventListener("abort", abort, { once: true });
      this.waiters.add(waiter);
      this.schedule();
    });
  }
  private interval(): number {
    return this.wakeOn?.changes.listening
      ? (this.wakeOn.fallbackMs ?? FALLBACK_POLL_MS)
      : this.pollMs;
  }
  /**
   * Also marks a notification nobody waited for: the caller read the generation just before
   * waiting, and a change between that read and the wait must not sit until the safety read.
   */
  private wake() {
    this.pending = true;
    if (!this.waiters.size || this.reading) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.poll();
  }
  /** At most one pending read: a timer, or a read in flight that reschedules itself. */
  private schedule() {
    if (this.timer || this.reading || !this.waiters.size) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.poll();
      },
      this.pending ? 0 : this.interval(),
    );
  }
  private async poll() {
    this.reading = true;
    this.pending = false;
    let generation: number | null = null;
    let failure: unknown = null;
    try {
      generation = await this.read();
    } catch (error) {
      failure = error;
    } finally {
      this.reading = false;
    }
    // A settled waiter removes itself; deleting the current entry is safe while iterating.
    for (const waiter of this.waiters)
      if (generation === null) waiter.reject(failure);
      else waiter.resolve(generation);
    this.schedule();
  }
}

/** The content of one generation and what identifies it: sha256 of its canonical JSON. */
export type StreamSnapshot<T> = { generation: number; digest: string; content: T };
/** As sent: the canonical body is the content plus `issuedAt`, and the signature covers it. */
export type SignedSnapshot = {
  generation: number;
  digest: string;
  body: string;
  signature: string;
};

export const contentDigest = (content: unknown) =>
  createHash("sha256").update(canonicalJson(content)).digest("hex");

export type SignedStreamOptions<T> = {
  /** The current generation; cheap, read every `pollMs` while someone waits. */
  readGeneration: () => Promise<number>;
  /**
   * One consistent read (a REPEATABLE READ transaction) of the generation and the content as of
   * that generation. It must not depend on the clock, so every replica builds the same content.
   */
  project: () => Promise<T>;
  sign: (body: string) => string;
  /** Snapshots kept for diffing against an agent's generation (deltas). */
  keep?: number;
  /** A signed body is reused this long; agents measure freshness from its `issuedAt`. */
  reuseMs?: number;
  pollMs?: number;
  wakeOn?: WakeOn;
  now?: () => number;
};

/**
 * Builds each generation once per process and keeps the most recent ones (oldest dropped
 * first). Concurrent requests share one build, and one signature for `reuseMs`.
 */
export class SignedStream<T extends { generation: number }> {
  private readonly options: Required<Omit<SignedStreamOptions<T>, "pollMs" | "wakeOn">>;
  private readonly watcher: GenerationWatcher;
  private readonly snapshots = new Map<number, StreamSnapshot<T>>();
  private readonly signatures = new Map<number, { at: number; value: SignedSnapshot }>();
  private building: Promise<StreamSnapshot<T>> | null = null;
  /** Builds done, for tests and metrics. */
  builds = 0;
  constructor(options: SignedStreamOptions<T>) {
    this.options = { keep: 8, reuseMs: 10_000, now: Date.now, ...options };
    this.watcher = new GenerationWatcher(options.readGeneration, options.pollMs, options.wakeOn);
  }
  generation(): Promise<number> {
    return this.options.readGeneration();
  }
  /** The first generation above `after`, or the latest seen when time runs out. */
  wait(after: number, timeoutMs: number, signal?: AbortSignal): Promise<number> {
    return this.watcher.wait(after, timeoutMs, signal);
  }
  /** A kept snapshot of exactly this generation. */
  recent(generation: number): StreamSnapshot<T> | undefined {
    return this.snapshots.get(generation);
  }
  /** The newest snapshot at `atLeast` or later (a generation the caller has already seen). */
  async snapshot(atLeast: number): Promise<StreamSnapshot<T>> {
    const newest = [...this.snapshots.values()].at(-1);
    if (newest && newest.generation >= atLeast) return newest;
    // A build already running may predate `atLeast`; then one more is needed.
    for (let attempt = 0; ; attempt++) {
      this.building ??= this.build().finally(() => {
        this.building = null;
      });
      const built = await this.building;
      if (built.generation >= atLeast || attempt === 1) return built;
    }
  }
  async signed(atLeast: number): Promise<SignedSnapshot> {
    const snapshot = await this.snapshot(atLeast);
    const now = this.options.now();
    const kept = this.signatures.get(snapshot.generation);
    if (kept && now - kept.at >= 0 && now - kept.at < this.options.reuseMs) return kept.value;
    const body = canonicalJson({ ...snapshot.content, issuedAt: new Date(now).toISOString() });
    const value = {
      generation: snapshot.generation,
      digest: snapshot.digest,
      body,
      signature: this.options.sign(body),
    };
    this.signatures.set(snapshot.generation, { at: now, value });
    for (const generation of this.signatures.keys())
      if (!this.snapshots.has(generation)) this.signatures.delete(generation);
    return value;
  }
  private async build(): Promise<StreamSnapshot<T>> {
    const content = await this.options.project();
    this.builds++;
    const snapshot = { generation: content.generation, digest: contentDigest(content), content };
    this.snapshots.delete(snapshot.generation);
    this.snapshots.set(snapshot.generation, snapshot);
    while (this.snapshots.size > this.options.keep)
      this.snapshots.delete(this.snapshots.keys().next().value!);
    return snapshot;
  }
}

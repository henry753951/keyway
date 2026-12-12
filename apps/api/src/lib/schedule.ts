import type { ChangeSource } from "./change-listener.ts";

/**
 * A background job that runs every `intervalMs`, never overlapping itself. `wake()` runs it
 * soon instead of waiting for the next interval (coalesced while a run is in progress), and
 * `stop()` cancels the timer and waits for a run in progress. Failures are logged by name and
 * error class only: job errors may carry upstream text that must not reach logs.
 */
export type ScheduledJob = { wake(): void; stop(): Promise<void> };

/** The channel jobs are woken on from any replica; the payload is the job's topic. */
export const JOBS_CHANNEL = "keyway_jobs";

/**
 * Session advisory locks on the process's dedicated connection (`PgBus`): a lock is held until
 * it is released or the connection ends, so a replica that dies frees its jobs at once.
 */
export interface JobLocks {
  /**
   * Whether this process holds `key` now (taking it when free). null when it cannot tell (the
   * connection is down): the job then runs anyway, as it would without a lock.
   */
  hold(key: string): Promise<boolean | null>;
  /** Lets `key` go, e.g. when the job stops, so another replica takes it without waiting. */
  release(key: string): Promise<void>;
}

/**
 * How often a replica that does not hold a job asks for it again, whatever the job's interval:
 * when the holder dies, an hourly job moves to another replica within a minute. The replica
 * that takes it runs it at once; it cannot see when the old holder last ran it, so a job may
 * run once more than its interval after a takeover (every locked job is safe to repeat).
 */
export const TAKEOVER_RETRY_MS = 60_000;

/** What makes a job coordinate with the other replicas; both parts are optional. */
export type JobCoordination = {
  /** Run on one replica at a time: the others skip their turn while one holds the job. */
  locks?: JobLocks;
  /** The jobs channel (`bus.changes(JOBS_CHANNEL)`), for jobs that wake on a topic. */
  changes?: ChangeSource;
};

type Options = {
  initialDelayMs?: number;
  /** Takes the job's lock before each run; see `JobCoordination.locks`. */
  locks?: JobLocks | undefined;
  /** How often to ask for the lock again while another replica holds it. */
  takeoverRetryMs?: number;
  /**
   * Runs at once when `topic` is notified on the jobs channel (by a trigger or any replica's
   * `wake`). `intervalMs` is then only the safety net while the listener is up; while it is
   * down the job runs every `pollMs` instead, as notifications may be missed.
   */
  wakeOn?: { changes: ChangeSource | undefined; topic: string; pollMs: number } | undefined;
};

export function every(
  name: string,
  intervalMs: number,
  run: () => Promise<void>,
  { initialDelayMs = 0, locks, takeoverRetryMs = TAKEOVER_RETRY_MS, wakeOn }: Options = {},
): ScheduledJob {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let again = false;
  let stopped = false;
  let skipped = false;
  const changes = wakeOn?.changes;
  const interval = () => (!wakeOn || changes?.listening ? intervalMs : wakeOn.pollMs);
  const lockKey = `job:${name}`;

  const schedule = (delay: number) => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(tick, delay);
    timer.unref();
  };
  /** Skips the turn while another replica holds the job; an unknown answer runs it. */
  async function turn() {
    skipped = false;
    if (locks && (await locks.hold(lockKey)) === false) {
      skipped = true;
      return;
    }
    await run();
  }
  function tick() {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = turn()
      .catch((error: unknown) => {
        const kind = error instanceof Error ? error.name : typeof error;
        process.stderr.write(`${name} failed (${kind}).\n`);
      })
      .finally(() => {
        running = undefined;
        if (again) {
          again = false;
          schedule(0);
        } else schedule(skipped ? Math.min(interval(), takeoverRetryMs) : interval());
      });
  }
  const wake = () => {
    if (running) again = true;
    else schedule(0);
  };
  // A connection change also wakes it: a notification may have been missed meanwhile.
  const unsubscribe = changes && wakeOn ? changes.subscribe(wakeOn.topic, wake) : undefined;
  schedule(initialDelayMs);
  return {
    wake,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      unsubscribe?.();
      await running;
      await locks?.release(lockKey).catch(() => undefined);
    },
  };
}

/** `every`'s options for a job that runs on one replica at a time. */
export const exclusive = (coordination: JobCoordination | undefined) => ({
  locks: coordination?.locks,
});

/** `every`'s options for a job on one replica at a time that also wakes on `topic`. */
export const exclusiveOnTopic = (
  coordination: JobCoordination | undefined,
  topic: string,
  pollMs: number,
) => ({
  locks: coordination?.locks,
  wakeOn: { changes: coordination?.changes, topic, pollMs },
});

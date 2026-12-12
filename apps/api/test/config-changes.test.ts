import assert from "node:assert/strict";
import test from "node:test";
import { settleChange } from "../src/features/app-routes/config-changes.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { fakeConfigChanges } from "./fake-config-changes.ts";

/** Prisma enough for settleChange: a try-lock that is busy `busyPasses` times, then free. */
function compileDb(busyPasses: number) {
  const changes = fakeConfigChanges();
  const versions: { version: number; body: string }[] = [];
  let busy = busyPasses;
  const tx = {
    gatewayConfigChange: changes,
    gatewayConfigVersion: {
      async findFirst() {
        return versions.at(-1) ?? null;
      },
    },
    async $queryRaw() {
      if (busy > 0) {
        busy -= 1;
        return [{ locked: false }];
      }
      return [{ locked: true }];
    },
  };
  const db = {
    ...tx,
    async $transaction(run: (client: typeof tx) => Promise<unknown>) {
      return run(tx);
    },
  } as unknown as Db;
  return { db, changes };
}

// Without a signing key nothing is signed: the compile stamps changes with "no version".
const unsigned = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/keyway_unit",
  PUBLIC_ORIGIN: "http://127.0.0.1:5173",
  OTP_SECRET: "01234567890123456789012345678901",
});

test("a change waits for whoever holds the compile lock, then reads the version it got", async () => {
  const { db, changes } = compileDb(3);
  const change = Number((await changes.create()).id);
  const settled = await settleChange(db, unsigned, change, { waitMs: 1_000 });
  assert.deepEqual(settled, { configVersion: null, pending: false });
  assert.ok(changes.rows[0]!.compiledAt, "stamped by the pass that got the lock");
});

test("a change whose compile does not come in time answers pending", async () => {
  const { db, changes } = compileDb(1_000_000);
  const change = Number((await changes.create()).id);
  assert.deepEqual(await settleChange(db, unsigned, change, { waitMs: 30 }), {
    configVersion: null,
    pending: true,
  });
  assert.equal(changes.rows[0]!.compiledAt, null, "left for the sweep");
});

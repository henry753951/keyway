import assert from "node:assert/strict";
import test from "node:test";
import { isTransactionWriteConflict } from "../src/lib/db.ts";
import { Prisma } from "../src/generated/prisma/client.ts";

test("serializable write conflicts are recognized from Prisma and the PostgreSQL adapter", () => {
  const prismaConflict = new Prisma.PrismaClientKnownRequestError("conflict", {
    code: "P2034",
    clientVersion: "7.10.0",
  });
  const adapterConflict = Object.assign(
    new Error("TransactionWriteConflict", { cause: { kind: "TransactionWriteConflict" } }),
    { name: "DriverAdapterError" },
  );
  assert.equal(isTransactionWriteConflict(prismaConflict), true);
  assert.equal(isTransactionWriteConflict(adapterConflict), true);
  assert.equal(isTransactionWriteConflict(new Error("TransactionWriteConflict")), false);
  assert.equal(
    isTransactionWriteConflict(
      Object.assign(new Error("ConnectionClosed", { cause: { kind: "ConnectionClosed" } }), {
        name: "DriverAdapterError",
      }),
    ),
    false,
  );
});

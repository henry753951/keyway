import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../generated/prisma/client.ts";

export function createDb(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

export type Db = ReturnType<typeof createDb>;

export function isTransactionWriteConflict(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") ||
    (error instanceof Error &&
      error.name === "DriverAdapterError" &&
      typeof error.cause === "object" &&
      error.cause !== null &&
      "kind" in error.cause &&
      error.cause.kind === "TransactionWriteConflict")
  );
}

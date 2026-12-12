/**
 * The GatewayConfigChange table for in-memory Prisma fakes: changes are recorded, listed while
 * uncompiled, stamped by the compile and read back for the receipt.
 */
export function fakeConfigChanges() {
  const rows: { id: bigint; compiledAt: Date | null; version: number | null }[] = [];
  return {
    rows,
    async create() {
      const row = { id: BigInt(rows.length + 1), compiledAt: null, version: null };
      rows.push(row);
      return { id: row.id };
    },
    async findMany() {
      return rows.filter((row) => !row.compiledAt).map((row) => ({ id: row.id }));
    },
    async findUnique({ where }: { where: { id: bigint } }) {
      return rows.find((row) => row.id === where.id) ?? null;
    },
    async updateMany({
      where,
      data,
    }: {
      where: { id: { in: bigint[] } };
      data: { compiledAt: Date; version: number | null };
    }) {
      const ids = new Set(where.id.in);
      for (const row of rows) if (ids.has(row.id)) Object.assign(row, data);
      return { count: ids.size };
    },
    async deleteMany() {
      return { count: 0 };
    },
  };
}

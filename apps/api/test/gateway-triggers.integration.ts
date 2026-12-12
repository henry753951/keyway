// Every column the gateway access state reads must bump the generation when it changes, or
// agents keep serving the old state. The triggers live only in the migrations, so this reads
// what `accessContentIn` actually asks the database for and checks the triggers cover it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDb } from "../src/lib/db.ts";
import { accessContentIn, accessParts } from "../src/features/gateway/access-state.ts";
import { testDatabaseUrl } from "./test-database.ts";

type Field = { name: string; type: string; list: boolean; id: boolean; relation?: Relation };
type Relation = { name: string | null; fields: string[] };

/** The models in schema.prisma: enough to follow relations to the columns that hold them. */
function readSchema(path: string): Map<string, Map<string, Field>> {
  const models = new Map<string, Map<string, Field>>();
  for (const [, name, body] of readFileSync(path, "utf8").matchAll(
    /^model (\w+) \{\n([^}]*)\}/gm,
  )) {
    const fields = new Map<string, Field>();
    for (const line of body!.split("\n")) {
      const match = /^\s+(\w+)\s+(\w+)(\[\])?\??(.*)$/.exec(line);
      if (!match) continue;
      const [, fieldName, type, list, rest] = match;
      const relation = /@relation\(([^)]*)\)/.exec(rest!)?.[1];
      fields.set(fieldName!, {
        name: fieldName!,
        type: type!,
        list: Boolean(list),
        id: /@id\b/.test(rest!),
        ...(relation !== undefined && {
          relation: {
            name: /^"([^"]+)"/.exec(relation.trim())?.[1] ?? null,
            fields:
              /fields:\s*\[([^\]]*)\]/
                .exec(relation)?.[1]
                ?.split(",")
                .map((item) => item.trim()) ?? [],
          },
        }),
      });
    }
    models.set(name!, fields);
  }
  return models;
}

const schema = readSchema(new URL("../../../prisma/schema.prisma", import.meta.url).pathname);

/** What the reader touches: columns per table, and tables whose new rows can enter the state. */
const reads = new Map<string, Set<string>>();
const rowSets = new Set<string>();
const read = (table: string, column: string) => {
  const field = schema.get(table)?.get(column);
  assert.ok(field, `${table}.${column} is in the schema`);
  if (!field.id) reads.set(table, (reads.get(table) ?? new Set()).add(column));
};

/** The relation's foreign key, on whichever side holds it; returns the related model. */
function follow(model: string, field: Field): string {
  const target = field.type;
  if (field.relation?.fields.length)
    for (const column of field.relation.fields) read(model, column);
  else {
    const owner = [...schema.get(target)!.values()].find(
      (other) =>
        other.type === model &&
        other.relation?.fields.length &&
        (other.relation.name ?? null) === (field.relation?.name ?? null),
    );
    assert.ok(owner, `${model}.${field.name} has an owning side in ${target}`);
    for (const column of owner.relation!.fields) read(target, column);
  }
  if (field.list) rowSets.add(target);
  return target;
}

const nested = new Set(["some", "every", "none", "is", "isNot"]);
function walkWhere(model: string, where: Record<string, unknown> | undefined): void {
  for (const [key, value] of Object.entries(where ?? {})) {
    if (key === "AND" || key === "OR" || key === "NOT") {
      for (const part of [value].flat()) walkWhere(model, part as Record<string, unknown>);
      continue;
    }
    const field = schema.get(model)!.get(key);
    assert.ok(field, `${model}.${key} is in the schema`);
    if (schema.has(field.type)) {
      const target = follow(model, field);
      const filter = value as Record<string, unknown>;
      const inner = Object.keys(filter).find((name) => nested.has(name));
      walkWhere(target, (inner ? filter[inner] : filter) as Record<string, unknown>);
    } else read(model, key);
  }
}

function walkArgs(model: string, args: Record<string, unknown> | true): void {
  if (args === true) return;
  walkWhere(model, args.where as Record<string, unknown> | undefined);
  for (const order of [args.orderBy ?? []].flat())
    for (const column of Object.keys(order as object)) read(model, column);
  for (const [key, value] of Object.entries((args.select ?? {}) as Record<string, unknown>)) {
    const field = schema.get(model)!.get(key);
    assert.ok(field, `${model}.${key} is in the schema`);
    if (schema.has(field.type))
      walkArgs(follow(model, field), value as Record<string, unknown> | true);
    else read(model, key);
  }
}

// A client that answers every read with nothing and remembers the question.
const modelOf = (delegate: string) => delegate[0]!.toUpperCase() + delegate.slice(1);
const recorder = new Proxy(
  {},
  {
    get: (_, delegate: string) => {
      const model = modelOf(delegate);
      assert.ok(schema.has(model), `${model} is a model`);
      const query =
        (many: boolean) =>
        async (args: Record<string, unknown> = {}) => {
          // A lookup by ids found elsewhere adds no rows of its own.
          const where = args.where as { id?: { in?: unknown } } | undefined;
          if (many && !where?.id?.in) rowSets.add(model);
          walkArgs(model, args);
          return many ? [] : null;
        };
      return { findMany: query(true), findFirst: query(false), findUnique: query(false) };
    },
  },
);
await accessContentIn(recorder as never, { fingerprint: "recorder" });
reads.delete("GatewayAuthState");
rowSets.delete("GatewayAuthState");

/** What one part's reader touches, recorded the same way. */
async function recordPart(run: () => Promise<unknown>) {
  const saved = [new Map(reads), new Set(rowSets)] as const;
  reads.clear();
  rowSets.clear();
  await run();
  const part = { reads: new Map(reads), rowSets: new Set(rowSets) };
  reads.clear();
  rowSets.clear();
  for (const [table, columns] of saved[0]) reads.set(table, columns);
  for (const table of saved[1]) rowSets.add(table);
  return part;
}
const tx = recorder as never;
const parts = {
  sessions: await recordPart(() => accessParts.sessions(tx)),
  tokens: await recordPart(() => accessParts.tokens(tx)),
  routes: await recordPart(() => accessParts.routes(tx)),
  users: await recordPart(() => accessParts.users(tx, ["x"])),
  key: await recordPart(() => accessParts.key(tx, "recorder")),
};
// The recorder must have seen the reader, or the checks below pass on nothing.
assert.ok(reads.get("GatewaySession")?.has("tokenHash"));
assert.ok(reads.get("User")?.has("email"));
assert.ok(reads.get("Role")?.has("key"));
assert.ok(rowSets.has("AccessTokenRoute"));

const databaseUrl = testDatabaseUrl();
const db = createDb(databaseUrl.href);

try {
  const triggers = await db.$queryRaw<
    { table: string; type: number; columns: string[]; definition: string }[]
  >`
    SELECT c.relname AS "table", t.tgtype::int AS "type", pg_get_triggerdef(t.oid) AS "definition",
      ARRAY(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(num)
        JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = k.num) AS "columns"
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND p.proname = 'gateway_auth_bump'`;
  // pg_trigger.tgtype: INSERT 4, DELETE 8, UPDATE 16.
  const uncovered = (
    covering: typeof triggers,
    touched: { reads: Map<string, Set<string>>; rowSets: Set<string> },
  ) => {
    const on = (table: string, bit: number) =>
      covering.filter((row) => row.table === table && (row.type & bit) !== 0);
    const missing: string[] = [];
    for (const [table, columns] of touched.reads) {
      if (on(table, 8).length === 0) missing.push(`DELETE on ${table}`);
      for (const column of columns)
        if (!on(table, 16).some((row) => row.columns.length === 0 || row.columns.includes(column)))
          missing.push(`UPDATE OF ${table}.${column}`);
    }
    for (const table of touched.rowSets)
      if (on(table, 4).length === 0) missing.push(`INSERT on ${table}`);
    return missing;
  };
  assert.deepEqual(
    uncovered(triggers, { reads, rowSets }),
    [],
    "add these to a gateway_auth_bump trigger",
  );

  // Each part is cached until its mark moves: the triggers on what it reads must name it.
  const named = (row: (typeof triggers)[number]) => {
    const args = /gateway_auth_bump\(([^)]*)\)/.exec(row.definition)?.[1] ?? "";
    return args.split(",").flatMap((arg) => (arg.trim() ? [arg.trim().replace(/^'|'$/g, "")] : []));
  };
  for (const [part, touched] of Object.entries(parts)) {
    assert.ok(touched.reads.size > 0, `the recorder saw the ${part} reader`);
    const covering = triggers.filter((row) => !named(row).length || named(row).includes(part));
    assert.deepEqual(uncovered(covering, touched), [], `these must rotate the ${part} mark`);
  }

  // And the triggers do what the catalog says.
  const before = await db.gatewayAuthState.findUniqueOrThrow({ where: { id: 1 } });
  await db.$executeRaw`UPDATE "Role" SET "key" = "key" WHERE false`;
  const after = await db.gatewayAuthState.findUniqueOrThrow({ where: { id: 1 } });
  assert.ok(after.generation > before.generation, "a statement on Role bumps the generation");
  assert.notEqual(after.routesMark, before.routesMark, "and rotates the parts it feeds");
  assert.notEqual(after.usersMark, before.usersMark);
  assert.equal(after.sessionsMark, before.sessionsMark, "but not the others");
  assert.equal(after.tokensMark, before.tokensMark);
  assert.equal(after.keyMark, before.keyMark);

  console.log(
    `gateway triggers cover ${[...reads.values()].reduce((sum, set) => sum + set.size, 0)} columns on ${reads.size} tables`,
  );
} finally {
  await db.$disconnect();
}

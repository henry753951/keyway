import { readFile, writeFile } from "node:fs/promises";
import openapiTS, { astToString } from "openapi-typescript";
import type { OpenAPI3 } from "openapi-typescript";
import { createApp } from "../app.ts";
import { apiDocument } from "../http/openapi-doc.ts";
import { readConfig } from "../lib/config.ts";
import { createDb } from "../lib/db.ts";
import { zodModule } from "./openapi-zod.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/keyway_schema",
  PUBLIC_ORIGIN: "http://127.0.0.1:5173",
  OTP_SECRET: "01234567890123456789012345678901",
});
const app = createApp({ db: createDb(config.DATABASE_URL), config });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
// Everything, internal operations included: the dashboard's types need them all.
const document: unknown = JSON.parse(JSON.stringify(apiDocument(app, origin, false)));
// What GET /api/openapi.json serves (internal operations left out): the contract for outside
// clients, which is the only one they may vendor.
const publicDocument: unknown = JSON.parse(JSON.stringify(apiDocument(app, origin, true)));
if (!document || typeof document !== "object" || !("openapi" in document))
  throw new Error("Invalid OpenAPI document");
/**
 * zod-openapi writes a nullable reference as `allOf: [$ref, { type: ["object", "null"] }]`, which
 * openapi-typescript reads as never null; for the types, spell it `anyOf: [$ref, null]`.
 */
function nullableRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(nullableRefs);
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value).map(([key, item]) => [key, nullableRefs(item)] as const);
  const node = Object.fromEntries(entries) as Record<string, unknown>;
  const parts = node.allOf;
  if (Array.isArray(parts) && parts.length === 2) {
    const bare = parts.findIndex(
      (part) => JSON.stringify(part) === JSON.stringify({ type: ["object", "null"] }),
    );
    if (bare !== -1) {
      const { allOf: _, ...rest } = node;
      return { ...rest, anyOf: [parts[1 - bare], { type: "null" }] };
    }
  }
  return node;
}
const definitions = astToString(await openapiTS(nullableRefs(document) as OpenAPI3));
const outputs = [
  [new URL("../../openapi.json", import.meta.url), `${JSON.stringify(document, null, 2)}\n`],
  [
    new URL("../../openapi.public.json", import.meta.url),
    `${JSON.stringify(publicDocument, null, 2)}\n`,
  ],
  [new URL("../../../dashboard/src/api/schema.gen.ts", import.meta.url), definitions],
  [
    new URL("../../../dashboard/src/api/schemas.zod.gen.ts", import.meta.url),
    zodModule(document as Parameters<typeof zodModule>[0]),
  ],
] as const;
if (process.argv.includes("--check")) {
  for (const [path, expected] of outputs) {
    const actual = await readFile(path, "utf8").catch(() => "");
    if (actual !== expected) throw new Error(`${path.pathname} is stale; run bun run openapi`);
  }
  process.stdout.write("OpenAPI schema and dashboard types are current.\n");
} else {
  await Promise.all(outputs.map(([path, contents]) => writeFile(path, contents)));
  process.stdout.write("Generated API schema and dashboard types.\n");
}

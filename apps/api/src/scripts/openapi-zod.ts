/**
 * Zod parsers for the dashboard, from the OpenAPI document's component schemas. They check the
 * shape of a response (types, required fields, null, enums), not the request limits (lengths,
 * formats, patterns): a response is checked against what the dashboard reads, so a limit the
 * API only applies to input never rejects a reply. The output is `zod/mini`, which keeps the
 * bundle small, and states that each parser yields the type `openapi-typescript` generated.
 * Objects keep keys the schema does not name (a WebAuthn options blob passes through whole).
 */

type Schema = {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  allOf?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  discriminator?: { propertyName: string };
  default?: unknown;
};

const refName = (ref: string) => ref.replace("#/components/schemas/", "");
const literal = (value: unknown) => JSON.stringify(value);

/** `{ type: ["object", "null"] }` with nothing else: the null half of a nullable `$ref`. */
const isBareNullable = (schema: Schema) =>
  Array.isArray(schema.type) &&
  schema.type.includes("null") &&
  !schema.properties &&
  !schema.items &&
  !schema.enum;

function convert(schema: Schema, ref: (name: string) => string): string {
  if (schema.$ref) return ref(refName(schema.$ref));
  if (schema.allOf) {
    const parts = schema.allOf.filter((part) => !isBareNullable(part));
    const nullable = parts.length < schema.allOf.length;
    const body = parts
      .map((part) => convert(part, ref))
      .reduce((left, right) => `z.intersection(${left}, ${right})`);
    return nullable ? `z.nullable(${body})` : body;
  }
  const union = schema.oneOf ?? schema.anyOf;
  if (union) {
    const options = union.map((part) => convert(part, ref)).join(", ");
    return schema.discriminator
      ? `z.discriminatedUnion(${literal(schema.discriminator.propertyName)}, [${options}])`
      : `z.union([${options}])`;
  }
  const types = [schema.type ?? []].flat();
  const nullable = types.includes("null");
  const type = types.find((name) => name !== "null");
  let body: string;
  if (schema.enum) {
    const values = schema.enum.filter((value) => value !== null);
    body = values.every((value) => typeof value === "string")
      ? `z.enum([${values.map(literal).join(", ")}])`
      : values.length === 1
        ? `z.literal(${literal(values[0])})`
        : `z.union([${values.map((value) => `z.literal(${literal(value)})`).join(", ")}])`;
  } else if (type === "string") body = "z.string()";
  else if (type === "integer") body = "z.int()";
  else if (type === "number") body = "z.number()";
  else if (type === "boolean") body = "z.boolean()";
  else if (type === "array")
    body = `z.array(${schema.items ? convert(schema.items, ref) : "z.unknown()"})`;
  else if (type === "object" || schema.properties) {
    const required = new Set(schema.required ?? []);
    const fields = Object.entries(schema.properties ?? {}).map(([name, field]) => {
      let value = convert(field, ref);
      if (!required.has(name))
        value =
          field.default === undefined
            ? `z.optional(${value})`
            : `z._default(${value}, ${literal(field.default)})`;
      return `${literal(name)}: ${value}`;
    });
    const extra = schema.additionalProperties;
    body =
      fields.length === 0 && extra && typeof extra === "object"
        ? `z.record(z.string(), ${convert(extra, ref)})`
        : fields.length === 0 && extra === undefined
          ? "z.record(z.string(), z.never())"
          : `z.looseObject({ ${fields.join(", ")} })`;
  } else if (type === undefined && !nullable) body = "z.unknown()";
  else if (type === undefined) return "z.null()";
  else throw new Error(`Unsupported schema type ${type}`);
  return nullable ? `z.nullable(${body})` : body;
}

function references(schema: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) for (const item of schema) references(item, found);
  else if (schema && typeof schema === "object")
    for (const [key, value] of Object.entries(schema))
      if (key === "$ref" && typeof value === "string") found.add(refName(value));
      else references(value, found);
  return found;
}

export function zodModule(document: { components?: { schemas?: Record<string, Schema> } }): string {
  const schemas = document.components?.schemas ?? {};
  // Each schema after the ones it refers to; a reference back into a cycle is lazy.
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const lazy = new Set<string>();
  const visit = (name: string) => {
    if (state.get(name) === "done") return;
    if (state.get(name) === "visiting") {
      lazy.add(name);
      return;
    }
    state.set(name, "visiting");
    for (const other of [...references(schemas[name])].sort()) visit(other);
    state.set(name, "done");
    order.push(name);
  };
  for (const name of Object.keys(schemas).sort()) visit(name);
  const ref = (name: string) => (lazy.has(name) ? `z.lazy(() => ${name})` : name);
  const lines = [
    "// Generated by `bun run openapi` from the API's OpenAPI document. Do not edit.",
    'import * as z from "zod/mini";',
    'import type { components } from "./schema.gen";',
    "",
    ...order.map((name) => `const ${name} = ${convert(schemas[name]!, ref)};`),
    "",
    'type Schemas = components["schemas"];',
    "/** Each parser yields its generated type; the assignment fails to compile if they differ. */",
    "export const schemas: { [K in keyof Schemas]: z.ZodMiniType<Schemas[K]> } = {",
    ...Object.keys(schemas)
      .sort()
      .map((name) => `  ${name},`),
    "};",
    "",
  ];
  return lines.join("\n");
}

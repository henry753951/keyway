import assert from "node:assert/strict";
import test from "node:test";
import { zodModule } from "../src/scripts/openapi-zod.ts";

const module = (schemas: Record<string, unknown>) =>
  zodModule({ components: { schemas } } as Parameters<typeof zodModule>[0]);

test("checks shape, not request limits", () => {
  const out = module({
    Item: {
      type: "object",
      properties: {
        id: { type: "string", format: "uuid", maxLength: 36 },
        count: { type: "integer", minimum: 0 },
        note: { type: ["string", "null"] },
        kind: { type: "string", enum: ["a", "b"] },
        ok: { type: "boolean", enum: [true] },
        tags: { type: "array", items: { type: "string" }, maxItems: 3 },
        limit: { type: "integer", default: 10 },
        extra: { type: "string" },
      },
      required: ["id", "count", "note", "kind", "ok", "tags"],
    },
  });
  assert.match(
    out,
    /const Item = z\.looseObject\(\{ "id": z\.string\(\), "count": z\.int\(\), "note": z\.nullable\(z\.string\(\)\), "kind": z\.enum\(\["a", "b"\]\), "ok": z\.literal\(true\), "tags": z\.array\(z\.string\(\)\), "limit": z\._default\(z\.int\(\), 10\), "extra": z\.optional\(z\.string\(\)\) \}\);/,
  );
});

test("follows references in order, nullable references and discriminated unions", () => {
  const out = module({
    Wrapper: {
      type: "object",
      properties: {
        inner: { allOf: [{ $ref: "#/components/schemas/Inner" }, { type: ["object", "null"] }] },
        pick: {
          oneOf: [{ $ref: "#/components/schemas/Inner" }, { $ref: "#/components/schemas/Other" }],
          discriminator: { propertyName: "type" },
        },
      },
      required: ["inner", "pick"],
    },
    Inner: {
      type: "object",
      properties: { type: { type: "string", enum: ["I"] } },
      required: ["type"],
    },
    Other: {
      type: "object",
      properties: { type: { type: "string", enum: ["O"] } },
      required: ["type"],
    },
  });
  assert.ok(out.indexOf("const Inner") < out.indexOf("const Wrapper"));
  assert.ok(out.indexOf("const Other") < out.indexOf("const Wrapper"));
  assert.match(out, /"inner": z\.nullable\(Inner\)/);
  assert.match(out, /"pick": z\.discriminatedUnion\("type", \[Inner, Other\]\)/);
});

test("a cycle refers back lazily", () => {
  const out = module({
    Node: {
      type: "object",
      properties: { children: { type: "array", items: { $ref: "#/components/schemas/Node" } } },
      required: ["children"],
    },
  });
  assert.match(out, /"children": z\.array\(z\.lazy\(\(\) => Node\)\)/);
});

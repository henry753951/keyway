import assert from "node:assert/strict";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Db } from "../src/lib/db.ts";
import {
  parsePlannerConfig,
  registerRoutePlanner,
  semanticPreview,
  validateDraft,
} from "../src/features/route-planner/routes.ts";

const origin = "http://127.0.0.1:5173";
const source = {
  ROUTE_PLANNER_SUFFIXES: "apps.example.test",
  ROUTE_PLANNER_UPSTREAMS_JSON: JSON.stringify([
    { key: "notebook", origin: "http://10.2.3.4:8080" },
  ]),
};
const input = {
  name: "Notebook",
  hostnameLabel: "notebook",
  suffix: "apps.example.test",
  upstreamKey: "notebook",
};
const admin = {
  user: { id: crypto.randomUUID() },
  roles: ["admin"],
  method: "PASSKEY",
  verifiedAt: new Date(),
};

test("planner config is fail-closed and rejects metadata/public/open-proxy targets", () => {
  assert.deepEqual(parsePlannerConfig({}), { suffixes: [], upstreams: [] });
  const config = parsePlannerConfig(source);
  assert.equal(validateDraft(input, config, origin), null);
  assert.equal(
    validateDraft({ ...input, hostnameLabel: "login" }, config, origin),
    "reserved_hostname",
  );
  assert.equal(
    validateDraft({ ...input, suffix: "evil.example" }, config, origin),
    "suffix_not_approved",
  );
  assert.equal(
    validateDraft({ ...input, upstreamKey: "other" }, config, origin),
    "upstream_not_approved",
  );
  for (const target of [
    "http://169.254.169.254",
    "http://100.100.100.200",
    "http://8.8.8.8",
    "http://metadata.google.internal",
    "http://127.0.0.1@10.0.0.1",
    "http://10.0.0.1/path",
    "http://10.0.0.1:0",
  ]) {
    assert.throws(() =>
      parsePlannerConfig({
        ...source,
        ROUTE_PLANNER_UPSTREAMS_JSON: JSON.stringify([{ key: "bad", origin: target }]),
      }),
    );
  }
  assert.throws(() =>
    parsePlannerConfig({ ...source, ROUTE_PLANNER_SUFFIXES: "*.apps.example.test" }),
  );
});

test("preview is a local semantic draft diff and never reports a publish", () => {
  const config = parsePlannerConfig(source);
  const first = semanticPreview(input, null, config);
  assert.equal(first.baseline, "EMPTY_DRAFT");
  assert.equal(first.publishedState, "NOT_QUERIED");
  assert.equal(first.wouldPublish, false);
  assert.deepEqual(
    first.changes.map((change) => change.field),
    ["name", "hostname", "upstream"],
  );
  const baseline = {
    ...input,
    upstreamOrigin: "http://10.2.3.4:8080",
    id: crypto.randomUUID(),
    revision: 2,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const changed = semanticPreview({ ...input, name: "Updated" }, baseline, config);
  assert.deepEqual(changed.changes, [{ field: "name", from: "Notebook", to: "Updated" }]);
  assert.equal(changed.baselineRevision, 2);
  const repointed = semanticPreview(
    input,
    baseline,
    parsePlannerConfig({
      ...source,
      ROUTE_PLANNER_UPSTREAMS_JSON: JSON.stringify([
        { key: "notebook", origin: "http://10.2.3.5:8080" },
      ]),
    }),
  );
  assert.deepEqual(repointed.changes, [
    { field: "upstream", from: "http://10.2.3.4:8080", to: "http://10.2.3.5:8080" },
  ]);
});

test("admin routes accept email sessions but reject guests and non-admins", async () => {
  let reads = 0;
  const db = {
    async $queryRaw() {
      reads += 1;
      return [];
    },
  } as unknown as Db;
  const guest = new OpenAPIHono();
  registerRoutePlanner(guest, db, origin, async () => null, source);
  assert.equal((await guest.request("/api/v1/admin/route-drafts")).status, 401);
  const email = new OpenAPIHono();
  registerRoutePlanner(email, db, origin, async () => ({ ...admin, method: "EMAIL" }), source);
  assert.equal((await email.request("/api/v1/admin/route-drafts")).status, 200);
  const member = new OpenAPIHono();
  registerRoutePlanner(member, db, origin, async () => ({ ...admin, roles: ["member"] }), source);
  const denied = await member.request("/api/v1/admin/route-drafts");
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "forbidden" });
  reads = 0;
  const app = new OpenAPIHono();
  registerRoutePlanner(app, db, origin, async () => admin, source);
  const post = (body: object) =>
    app.request("/api/v1/admin/route-drafts/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await post({ ...input, hostnameLabel: "admin" })).status, 400);
  assert.equal((await post({ ...input, upstreamKey: "metadata" })).status, 400);
  assert.equal((await post({ ...input, suffix: "evil.example" })).status, 400);
  assert.equal((await post({ ...input, unexpected: true })).status, 400);
  assert.equal(reads, 0);
  const spec = await app.request("/api/openapi.json");
  assert.equal(spec.status, 404); // app.ts exposes the document after all modules register.
});

test("draft CRUD and preview use local storage, optimistic revision, and audit writes", async () => {
  type Row = typeof input & {
    id: string;
    upstreamOrigin: string;
    revision: number;
    createdAt: Date;
    updatedAt: Date;
  };
  const rows = new Map<string, Row>();
  const actions: string[] = [];
  const query = async (strings: TemplateStringsArray, ...values: unknown[]): Promise<Row[]> => {
    const sql = strings.join("?");
    if (sql.includes('SELECT "id"')) {
      const [label, suffix, except] = values;
      return [...rows.values()].filter(
        (row) => row.hostnameLabel === label && row.suffix === suffix && row.id !== except,
      );
    }
    if (sql.includes("SELECT *") && sql.includes('WHERE "id"'))
      return rows.has(String(values[0])) ? [rows.get(String(values[0]))!] : [];
    if (sql.includes("SELECT *")) return [...rows.values()];
    if (sql.includes("INSERT INTO")) {
      const [id, name, hostnameLabel, suffix, upstreamKey, upstreamOrigin] = values.map(String);
      const now = new Date();
      const row = {
        id: id!,
        name: name!,
        hostnameLabel: hostnameLabel!,
        suffix: suffix!,
        upstreamKey: upstreamKey!,
        upstreamOrigin: upstreamOrigin!,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(row.id, row);
      return [row];
    }
    if (sql.includes("UPDATE")) {
      const [name, hostnameLabel, suffix, upstreamKey, upstreamOrigin, id, revision] = values;
      const previous = rows.get(String(id));
      if (!previous || previous.revision !== revision) return [];
      const row = {
        ...previous,
        name: String(name),
        hostnameLabel: String(hostnameLabel),
        suffix: String(suffix),
        upstreamKey: String(upstreamKey),
        upstreamOrigin: String(upstreamOrigin),
        revision: previous.revision + 1,
        updatedAt: new Date(),
      };
      rows.set(row.id, row);
      return [row];
    }
    throw new Error("Unexpected planner SQL");
  };
  const tx = {
    $queryRaw: query,
    auditEvent: {
      async create({ data }: { data: { action: string } }) {
        actions.push(data.action);
      },
    },
  };
  const db = {
    $queryRaw: query,
    async $transaction<T>(fn: (client: typeof tx) => Promise<T>) {
      return fn(tx);
    },
  } as unknown as Db;
  const app = new OpenAPIHono();
  registerRoutePlanner(app, db, origin, async () => admin, source);
  const send = (path: string, method: string, body: object) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const created = await send("/api/v1/admin/route-drafts", "POST", input);
  assert.equal(created.status, 201);
  const first = (await created.json()) as { id: string; revision: number; state: string };
  assert.equal(first.state, "DRAFT_NOT_PUBLISHED");
  assert.equal((await app.request("/api/v1/admin/route-drafts")).status, 200);
  const preview = await send("/api/v1/admin/route-drafts/preview", "POST", {
    ...input,
    id: first.id,
    name: "Updated",
  });
  assert.equal(preview.status, 200);
  const diff = (await preview.json()) as { changes: { field: string }[]; wouldPublish: boolean };
  assert.deepEqual(
    diff.changes.map((change) => change.field),
    ["name"],
  );
  assert.equal(diff.wouldPublish, false);
  const updated = await send(`/api/v1/admin/route-drafts/${first.id}`, "PATCH", {
    ...input,
    name: "Updated",
    expectedRevision: 1,
  });
  assert.equal(updated.status, 200);
  assert.equal(((await updated.json()) as { revision: number }).revision, 2);
  const stale = await send(`/api/v1/admin/route-drafts/${first.id}`, "PATCH", {
    ...input,
    expectedRevision: 1,
  });
  assert.equal(stale.status, 409);
  assert.deepEqual(actions, ["proxy_route_draft.create", "proxy_route_draft.update"]);
});

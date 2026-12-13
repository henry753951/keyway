import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linkExistingNas } from "../src/features/nas/link-existing.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { testDatabaseUrl } from "./test-database.ts";

const databaseUrl = testDatabaseUrl();
assert.equal(databaseUrl.protocol, "postgresql:");
assert.equal(databaseUrl.search, "");
const db = createDb(databaseUrl.href);

function temporaryCertificate() {
  const directory = mkdtempSync(join(tmpdir(), "keyway-nas-link-"));
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
      ],
      { cwd: directory, stdio: "ignore", env: { PATH: process.env.PATH } },
    );
    return {
      key: readFileSync(join(directory, "key.pem")),
      cert: readFileSync(join(directory, "cert.pem")),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const tls = temporaryCertificate();
const rows = [
  {
    userId: randomUUID(),
    username: "member",
    nasUid: 2011,
    description: "Directory entry 11",
    tier: "MEMBER" as const,
  },
  {
    userId: randomUUID(),
    username: "owner",
    nasUid: 2012,
    description: "Directory entry 12",
    tier: "ADMIN" as const,
  },
];
const remote = rows.map((row) => ({
  name: row.username,
  uid: row.nasUid,
  description: row.description,
  email: row.username + "@example.test",
  expired: "normal",
}));
const reads = new Set<string>();
const unexpected: string[] = [];
const server = createServer(tls, async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const form = new URLSearchParams(body);
  const operation = form.get("api") + "." + form.get("method");
  const reply = (data: unknown) => response.end(JSON.stringify({ success: true, data }));
  if (request.method !== "POST" || request.url?.includes("?"))
    unexpected.push("DSM request must use POST without query credentials");
  if (operation === "SYNO.API.Auth.login")
    return reply({ sid: "fake-session", synotoken: "fake-token" });
  if (
    request.headers.cookie !== "id=fake-session" ||
    request.headers["x-syno-token"] !== "fake-token"
  )
    unexpected.push("Missing DSM session headers");
  if (operation === "SYNO.API.Auth.logout") return reply({});
  if (operation === "SYNO.Core.User.get") {
    const name = form.get("name") ?? "";
    reads.add(name);
    return reply({ users: remote.filter((user) => user.name === name) });
  }
  unexpected.push(operation);
  response.end(JSON.stringify({ success: false, error: { code: 103 } }));
});

async function snapshot() {
  return {
    users: await db.user.findMany({ orderBy: { username: "asc" } }),
    accounts: await db.nasAccount.findMany({ orderBy: { username: "asc" } }),
  };
}

server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const config = readConfig({
    DATABASE_URL: databaseUrl.href,
    PUBLIC_ORIGIN: "https://portal.example.test",
    OTP_SECRET: "local-integration-only-".repeat(2),
    NAS_SYNC_ENABLED: "false",
    NAS_API_ORIGIN: `https://127.0.0.1:${address.port}`,
    NAS_API_USERNAME: "connector",
    NAS_API_PASSWORD: "test-only-".repeat(5),
    NAS_API_CA_PEM: tls.cert.toString(),
    NAS_API_SERVERNAME: "localhost",
  });
  await db.user.createMany({
    data: rows.map((row, index) => ({
      id: row.userId,
      username: row.username,
      displayName: row.username,
      email: remote[index]!.email,
      status: index === 0 ? ("ACTIVE" as const) : ("PENDING" as const),
      activatedAt: index === 0 ? new Date() : null,
    })),
  });
  const before = await snapshot();
  await linkExistingNas(db, config, [...rows], false);
  assert.deepEqual(reads, new Set(rows.map((row) => row.username)));
  assert.deepEqual(await snapshot(), before, "preview must not assign a tier or create a binding");

  // A successful preview cannot authorize stale identities when applying the batch.
  for (const drift of [
    { uid: 3000 },
    { description: "Replacement" },
    { email: "other@example.test" },
  ]) {
    const original = remote[1]!;
    remote[1] = { ...original, ...drift };
    await assert.rejects(linkExistingNas(db, config, [...rows], true));
    assert.deepEqual(
      await snapshot(),
      before,
      "one mismatched identity must reject the entire batch",
    );
    remote[1] = original;
  }

  // A different Keyway account can already hold a UID under an old NAS name.
  const prior = await db.user.create({
    data: { username: "prior", displayName: "Prior", email: "prior@example.test" },
  });
  await db.nasAccount.create({
    data: { userId: prior.id, username: "prior", nasUid: rows[1]!.nasUid },
  });
  const occupied = await snapshot();
  await assert.rejects(linkExistingNas(db, config, [...rows], true));
  assert.deepEqual(await snapshot(), occupied, "UID conflicts must roll back even valid rows");
  await db.nasAccount.delete({ where: { userId: prior.id } });
  await db.user.delete({ where: { id: prior.id } });

  await linkExistingNas(db, config, [...rows], true);
  const applied = await snapshot();
  assert.equal(applied.accounts.length, rows.length);
  for (const row of rows) {
    const account = applied.accounts.find((a) => a.userId === row.userId);
    assert.ok(account?.linkedFingerprint);
    assert.equal(account.username, row.username);
    assert.equal(account.nasUid, row.nasUid);
    assert.equal(account.passwordSetAt, null);
    const user = applied.users.find((u) => u.id === row.userId);
    assert.equal(user?.nasTier, row.tier);
    assert.ok(user?.nasAccessUpdatedAt);
    assert.equal(user.status, before.users.find((u) => u.id === row.userId)?.status);
  }
  await linkExistingNas(db, config, [...rows].reverse(), true);
  assert.deepEqual(await snapshot(), applied, "repeat imports cannot reset reconciliation state");
  assert.deepEqual(unexpected, [], "linking must never modify DSM");
} finally {
  server.close();
  await db.$disconnect();
}

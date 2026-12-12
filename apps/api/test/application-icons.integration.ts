import { deleteApplicationRecord } from "../src/features/app-routes/sso-link.ts";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { CreateBucketCommand, DeleteBucketCommand, S3Client } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { createApp } from "../src/app.ts";
import {
  cleanIconObjects,
  createIconStorage,
  processIcon,
} from "../src/features/application-icons/storage.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { forgetKnownLimits } from "../src/lib/rate-limit.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { testDatabaseUrl } from "./test-database.ts";

// One real DB/API/S3 check, only synthetic rows and a fresh private bucket on local/CI containers.
const url = testDatabaseUrl();
if (new URL(process.env.S3_ENDPOINT ?? "http://unset").hostname !== "127.0.0.1")
  throw new Error("Use the local/CI S3 container (scripts/test-integration.sh starts it)");
const prefix = `icons-${randomBytes(8).toString("hex")}`;
const config = readConfig({ ...process.env, S3_BUCKET: prefix });
const db = createDb(url.href);
const storage = createIconStorage(config);
if (!storage) throw new Error("Supply local/CI S3 credentials");
const s3 = new S3Client({
  endpoint: config.S3_ENDPOINT!,
  region: config.S3_REGION,
  forcePathStyle: true,
  maxAttempts: 1,
  credentials: {
    accessKeyId: config.S3_ACCESS_KEY_ID!,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
  },
});
const users = [randomUUID(), randomUUID(), randomUUID()];
const tokens = users.map(() => sessionToken());
const appId = randomUUID();
const roleId = randomUUID();
let bucketCreated = false;
let reads = 0;
let failPut = false;
let failRemove = false;
let holdPut: ((id: string) => Promise<void>) | null = null;
const objects = new Set<string>();
const controlled = {
  async put(object: { id: string; applicationId: string }, bytes: Buffer) {
    if (failPut) throw new Error("Synthetic storage outage");
    objects.add(object.id);
    await storage.put(object, bytes);
    await holdPut?.(object.id);
  },
  async read(object: { id: string; applicationId: string }) {
    reads++;
    return storage.read(object);
  },
  async remove(object: { id: string; applicationId: string }) {
    if (failRemove) throw new Error("Synthetic cleanup outage");
    await storage.remove(object);
  },
};
const dependencies = {
  db,
  config,
  iconStorage: controlled,
};
const api = createApp(dependencies);
const second = createApp(dependencies);
function request(
  user: number | null,
  method = "GET",
  version?: string | null,
  body?: Buffer,
  target = api,
  origin = config.PUBLIC_ORIGIN,
  remove = false,
) {
  return target.request(
    `/api/v1/${method === "GET" ? "" : "admin/"}apps/${appId}/icon${remove ? "/remove" : ""}`,
    {
      method,
      headers: {
        origin,
        ...(user === null
          ? {}
          : { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}` }),
        ...(version === undefined ? {} : { "if-match": version ?? "none" }),
        ...(body ? { "content-type": "application/octet-stream" } : {}),
      },
      ...(body ? { body: new Uint8Array(body) } : {}),
    },
  );
}
const current = async () =>
  (await db.application.findUniqueOrThrow({ where: { id: appId } })).iconId;
// Deleting the rows is not enough: each process also remembers subjects it saw over a limit.
const resetBudget = () => {
  forgetKnownLimits(db);
  return db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "icon-upload" } } });
};
const windowEnd = () => new Date(Date.now() + 60_000);

try {
  // Readiness retry only for a newly started CI service.
  for (let attempt = 0; ; attempt++) {
    try {
      await s3.send(new CreateBucketCommand({ Bucket: prefix }), {
        abortSignal: AbortSignal.timeout(5000),
      });
      bucketCreated = true;
      break;
    } catch (error) {
      if (attempt === 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const admin = await db.role.upsert({
    where: { key: "admin" },
    update: {},
    create: { key: "admin", label: "Administrator" },
  });
  const member = await db.role.upsert({
    where: { key: "member" },
    update: {},
    create: { key: "member", label: "Member" },
  });
  await db.role.create({ data: { id: roleId, key: prefix, label: prefix } });
  for (let index = 0; index < users.length; index++) {
    await db.user.create({
      data: {
        id: users[index]!,
        username: `${prefix}-${index}`,
        email: `${prefix}-${index}@example.invalid`,
        displayName: prefix,
        status: "ACTIVE",
        activatedAt: new Date(),
        roles: {
          create:
            index === 0
              ? [{ roleId: admin.id }]
              : index === 1
                ? [{ roleId }, { roleId: member.id }]
                : [],
        },
        sessions: {
          create: {
            tokenHash: sessionDigest(tokens[index]!),
            authMethod: "INVITE",
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });
  }
  await db.application.create({
    data: {
      id: appId,
      slug: prefix,
      name: prefix,
      category: prefix,
      type: "BOOKMARK",
      url: "https://docs.example/",
      enabled: true,
      directoryRoles: { create: { roleId } },
      roles: { create: { roleId } },
    },
  });
  const png = await sharp({
    create: { width: 240, height: 120, channels: 4, background: "#1e587a" },
  })
    .withMetadata()
    .png()
    .toBuffer();
  const processed = await processIcon(png);
  const metadata = await sharp(processed).metadata();
  assert.deepEqual([metadata.format, metadata.width, metadata.height], ["webp", 128, 128]);
  assert.equal(metadata.exif, undefined);
  const { data, info } = await sharp(processed)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0);
  assert.equal(data[(64 * info.width + 64) * info.channels + 3], 255);
  assert.equal(
    data[(20 * info.width + 64) * info.channels + 3],
    0,
    "Keep the original aspect ratio",
  );
  for (const format of ["jpeg", "webp"] as const) {
    assert.equal(
      (await sharp(await processIcon(await sharp(png)[format]().toBuffer())).metadata()).width,
      128,
    );
  }
  const chunk = Buffer.alloc(20);
  chunk.writeUInt32BE(8);
  chunk.write("acTL", 4);
  chunk.writeUInt32BE(2, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 16)), 16);
  const apng = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  const frames = Buffer.alloc(16 * 32 * 4, 255);
  frames.fill(0, 0, 16 * 16 * 4);
  const animated = await sharp(frames, {
    raw: { width: 16, height: 32, channels: 4, pageHeight: 16 },
  })
    .webp({ delay: [100, 100] })
    .toBuffer();
  for (const input of [
    Buffer.from('<svg onload="alert(1)"/>'),
    apng,
    animated,
    png.subarray(0, 60),
    Buffer.alloc(2_097_153),
  ])
    await assert.rejects(processIcon(input));
  const huge = await sharp({
    create: { width: 4001, height: 4000, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  await assert.rejects(processIcon(huge));
  assert.equal((await request(null, "POST", null, png)).status, 401);
  assert.equal(
    (await request(1, "POST", null, png)).status,
    404,
    "members cannot see others' apps",
  );
  assert.equal((await request(0, "POST", null, png, api, "https://evil.example")).status, 403);
  assert.equal((await request(0, "POST", undefined, png)).status, 400);
  assert.equal((await request(0, "POST", null, Buffer.alloc(2_097_153))).status, 413);
  assert.equal((await request(0, "POST", null, Buffer.from("<svg/>"))).status, 400);
  // The image's own type works as well as a byte stream; anything else is refused.
  const typed = (type: string) =>
    api.request(`/api/v1/admin/apps/${appId}/icon`, {
      method: "POST",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[0]}`,
        "if-match": "none",
        "content-type": type,
      },
      body: new Uint8Array(png),
    });
  assert.equal((await typed("text/plain")).status, 415);
  assert.equal((await typed("image/png")).status, 200, "image/png uploads");
  const initial = (await current())!;
  const read = await request(1);
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("content-type"), "image/webp");
  assert.equal(read.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), processed);
  const before = reads;
  assert.equal((await request(null)).status, 401);
  assert.equal((await request(2)).status, 404);
  await db.application.update({ where: { id: appId }, data: { listed: false } });
  assert.equal((await request(1)).status, 404);
  assert.equal(reads, before, "Denied reads must not access S3");
  assert.equal((await request(0)).status, 200, "Admins can preview hidden drafts");
  await db.application.update({ where: { id: appId }, data: { listed: true, enabled: false } });
  assert.equal((await request(1)).status, 404);
  await db.application.update({ where: { id: appId }, data: { enabled: true } });
  const anonymous = await fetch(
    `${config.S3_ENDPOINT}/${prefix}/applications/${appId}/${initial}.webp`,
  );
  assert.equal(anonymous.status, 403);
  await anonymous.body?.cancel();
  failPut = true;
  assert.equal((await request(0, "POST", initial, png)).status, 503);
  failPut = false;
  assert.equal(await current(), initial, "Failed uploads preserve the active icon");
  assert.equal((await request(0, "POST", null, png)).status, 409);
  assert.equal(
    (await request(0, "POST", initial, png, createApp({ ...dependencies, iconStorage: null })))
      .status,
    503,
  );

  // Two API processes start from the same version; only one may publish its immutable object.
  await resetBudget();
  let putStarted!: () => void;
  let releasePut!: () => void;
  const held = new Promise<void>((resolve) => {
    putStarted = resolve;
  });
  const released = new Promise<void>((resolve) => {
    releasePut = resolve;
  });
  holdPut = async () => {
    putStarted();
    await released;
  };
  const slow = request(0, "POST", initial, png);
  await held;
  assert.equal(
    (await request(0, "POST", initial, png)).status,
    429,
    "Bound concurrent decoding per process",
  );
  holdPut = null;
  assert.equal((await request(0, "POST", initial, png, second)).status, 200);
  releasePut();
  assert.equal((await slow).status, 409);
  const active = (await current())!;
  assert.equal(
    (await request(0, "POST", initial, undefined, api, config.PUBLIC_ORIGIN, true)).status,
    409,
  );

  // Already used: 19 of everyone's 20, then 4 of one person's 5.
  for (const key of ["icon-upload-all:all", `icon-upload:${users[0]}`]) {
    await resetBudget();
    const seed = key.endsWith(":all") ? 19 : 4;
    await db.rateLimitBucket.create({ data: { key, count: seed, windowEnd: windowEnd() } });
    const version = (await current())!;
    const race = await Promise.all([
      request(0, "POST", version, png),
      request(0, "POST", version, png, second),
    ]);
    assert.deepEqual(
      race.map((r) => r.status).sort(),
      [200, 429],
      "Atomic per-actor and global budgets",
    );
    assert.equal((await db.rateLimitBucket.findUniqueOrThrow({ where: { key } })).count, seed + 2);
  }
  assert.ok(active);
  await db.applicationIconObject.updateMany({
    where: { applicationId: appId, expiresAt: { not: null } },
    data: { expiresAt: new Date(0) },
  });
  failRemove = true;
  await cleanIconObjects(db, controlled, 1);
  const leased = await db.applicationIconObject.findFirstOrThrow({
    where: { applicationId: appId, expiresAt: { gt: new Date() } },
  });
  assert.ok(leased.expiresAt!.getTime() <= Date.now() + 301_000);
  failRemove = false;
  await db.applicationIconObject.update({
    where: { id: leased.id },
    data: { expiresAt: new Date(0) },
  });
  await Promise.all([cleanIconObjects(db, controlled), cleanIconObjects(db, controlled)]);
  assert.equal(
    await db.applicationIconObject.count({ where: { applicationId: appId } }),
    1,
    "Cleanup preserves attached icons and retries pending objects",
  );
  const last = (await current())!;
  assert.ok(await storage.read({ id: last, applicationId: appId }));
  assert.equal(
    (await request(0, "POST", last, undefined, api, config.PUBLIC_ORIGIN, true)).status,
    200,
  );
  assert.equal(await current(), null);
  assert.equal((await request(1)).status, 404);
  await cleanIconObjects(db, controlled);
  assert.equal(await storage.read({ id: last, applicationId: appId }), null);
  assert.equal(await db.applicationIconObject.count({ where: { applicationId: appId } }), 0);
  // 圖示庫 presets: a Lucide glyph rendered to the same stored image, sharing the budget.
  await resetBudget();
  const cookieOf = (user: number) => `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}`;
  const call = (user: number | null, path: string, init: RequestInit = {}) =>
    api.request(`/api/v1${path}`, {
      ...init,
      headers: {
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        ...(user === null ? {} : { cookie: cookieOf(user) }),
        ...init.headers,
      },
    });
  const preset = (user: number, path: string, version: string | null, body: unknown) =>
    call(user, path, {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": version ?? "none" },
      body: JSON.stringify(body),
    });
  const appPreset = `/admin/apps/${appId}/icon/preset`;
  const home = { icon: "HouseIcon", color: "#1d5fd1" };
  assert.equal((await preset(1, appPreset, null, home)).status, 404, "managers only");
  for (const color of ["blue", "#FFF", "#12345G", "1D5FD1"])
    assert.equal((await preset(0, appPreset, null, { ...home, color })).status, 400, color);
  const unknown = await preset(0, appPreset, null, { ...home, icon: "NoSuchThingIcon" });
  assert.equal(unknown.status, 400);
  assert.equal(((await unknown.json()) as { error: string }).error, "unknown_icon");
  assert.equal((await preset(0, appPreset, null, { ...home, extra: 1 })).status, 400);
  assert.equal((await preset(0, appPreset, "none", home)).status, 200);
  const presetIcon = (await current())!;
  const presetObject = await db.applicationIconObject.findUniqueOrThrow({
    where: { id: presetIcon },
  });
  assert.deepEqual([presetObject.presetIcon, presetObject.presetColor], ["HouseIcon", "#1D5FD1"]);
  const tile = await request(1);
  assert.equal(tile.status, 200);
  {
    const { data } = await sharp(Buffer.from(await tile.arrayBuffer()))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(data[3], 255, "A preset fills the tile, opaque to the corner");
  }
  const adminApps = (await (await call(0, "/admin/apps")).json()) as {
    id: string;
    iconPreset: unknown;
  }[];
  assert.deepEqual(adminApps.find((entry) => entry.id === appId)?.iconPreset, {
    icon: "HouseIcon",
    color: "#1D5FD1",
    glyphColor: null,
  });
  // Uploading an image replaces the preset; the choice is no longer remembered.
  assert.equal((await request(0, "POST", presetIcon, png)).status, 200);
  const replaced = (await (await call(0, "/admin/apps")).json()) as typeof adminApps;
  assert.equal(replaced.find((entry) => entry.id === appId)?.iconPreset, null);

  // Link icons: same object model, managers write, and a link's icon follows its visibility.
  await resetBudget();
  const otherRole = await db.role.create({ data: { key: `${prefix}-x`, label: prefix } });
  const shared = await db.applicationLink.create({
    data: { applicationId: appId, label: "區網", url: "http://192.0.2.1/", position: 0 },
  });
  const limited = await db.applicationLink.create({
    data: {
      applicationId: appId,
      label: "內部",
      url: "https://internal.example/",
      position: 1,
      roles: { create: { roleId: otherRole.id } },
    },
  });
  const linkPath = (link: string, suffix = "") =>
    `/admin/apps/${appId}/links/${link}/icon${suffix}`;
  const readLink = (user: number | null, link: string) =>
    call(user, `/apps/${appId}/links/${link}/icon`);
  const upload = (user: number, link: string, version: string | null, bytes: Buffer) =>
    call(user, linkPath(link), {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "if-match": version ?? "none" },
      body: new Uint8Array(bytes),
    });
  const linkIcon = async (link: string) =>
    (await db.applicationLink.findUniqueOrThrow({ where: { id: link } })).iconId;
  assert.equal((await upload(1, shared.id, null, png)).status, 404, "members cannot write");
  assert.equal(
    (await upload(0, randomUUID(), null, png)).status,
    404,
    "a link of another app or none",
  );
  assert.equal((await upload(0, shared.id, null, Buffer.from("<svg/>"))).status, 400);
  assert.equal((await upload(0, shared.id, null, png)).status, 200);
  const sharedIcon = (await linkIcon(shared.id))!;
  assert.equal((await upload(0, shared.id, null, png)).status, 409, "compare-and-swap");
  assert.equal((await preset(0, linkPath(limited.id, "/preset"), null, home)).status, 200);
  const limitedIcon = (await linkIcon(limited.id))!;
  assert.equal(
    (await db.applicationIconObject.findUniqueOrThrow({ where: { id: limitedIcon } })).presetIcon,
    "HouseIcon",
  );
  assert.equal((await readLink(null, shared.id)).status, 401);
  assert.equal((await readLink(1, shared.id)).status, 200, "the app's people see a shared link");
  assert.equal((await readLink(2, shared.id)).status, 404, "not to those who cannot see the app");
  const deniedReads = reads;
  assert.equal((await readLink(1, limited.id)).status, 404, "a role-limited link stays hidden");
  assert.equal(reads, deniedReads, "Denied link reads must not access S3");
  assert.equal((await readLink(0, limited.id)).status, 200, "managers see every link");
  const directory = (await (await call(1, "/apps")).json()) as {
    id: string;
    links: { id: string; iconId: string | null }[];
  }[];
  assert.deepEqual(directory.find((entry) => entry.id === appId)?.links, [
    {
      id: shared.id,
      label: "區網",
      url: "http://192.0.2.1/",
      iconId: sharedIcon,
      iconGlyph: null,
    },
  ]);
  const removeLinkIcon = (link: string, version: string) =>
    call(0, linkPath(link, "/remove"), { method: "POST", headers: { "if-match": version } });
  assert.equal((await removeLinkIcon(shared.id, randomUUID())).status, 409);
  assert.equal((await removeLinkIcon(shared.id, sharedIcon)).status, 200);
  assert.equal(await linkIcon(shared.id), null);
  assert.equal((await readLink(1, shared.id)).status, 404);
  // Deleting a link expires its icon; cleanup then removes the stored object.
  assert.equal(
    (await call(0, `/admin/apps/${appId}/links/${limited.id}/delete`, { method: "POST" })).status,
    200,
  );
  assert.ok(
    (await db.applicationIconObject.findUniqueOrThrow({ where: { id: limitedIcon } })).expiresAt,
  );
  await cleanIconObjects(db, controlled);
  assert.equal(
    await db.applicationIconObject.count({ where: { id: { in: [sharedIcon, limitedIcon] } } }),
    0,
  );
  assert.equal(await storage.read({ id: limitedIcon, applicationId: appId }), null);
  await db.role.delete({ where: { id: otherRole.id } });

  // A link's preset may have no background: the directory carries its glyph to draw in place.
  await resetBudget();
  const plain = await db.applicationLink.create({
    data: { applicationId: appId, label: "文件", url: "https://docs.example/", position: 3 },
  });
  const plainPreset = linkPath(plain.id, "/preset");
  assert.equal(
    (await preset(0, appPreset, (await current()) ?? "none", { icon: "HouseIcon", color: null }))
      .status,
    400,
    "an app icon always has a background",
  );
  assert.equal(
    (
      await preset(0, plainPreset, null, {
        icon: "HouseIcon",
        color: "#1D5FD1",
        glyphColor: "#FFFFFF",
      })
    ).status,
    400,
    "with a background the glyph colour is derived",
  );
  assert.equal(
    (await preset(0, plainPreset, null, { icon: "HouseIcon", color: null, glyphColor: "red" }))
      .status,
    400,
  );
  assert.equal(
    (await preset(0, plainPreset, null, { icon: "HouseIcon", color: null })).status,
    200,
  );
  const plainIcon = (await linkIcon(plain.id))!;
  const plainObject = await db.applicationIconObject.findUniqueOrThrow({
    where: { id: plainIcon },
  });
  assert.deepEqual(
    [plainObject.presetIcon, plainObject.presetColor, plainObject.presetGlyphColor],
    ["HouseIcon", null, null],
  );
  const listed = async () =>
    (
      (await (await call(1, "/apps")).json()) as {
        id: string;
        links: {
          id: string;
          iconGlyph: {
            icon: string;
            color: string | null;
          } | null;
        }[];
      }[]
    )
      .find((entry) => entry.id === appId)
      ?.links.find((link) => link.id === plain.id);
  const drawn = (await listed())?.iconGlyph;
  assert.equal(drawn?.color, null, "follows the chip's text colour");
  assert.equal(drawn?.icon, "HouseIcon");
  {
    // The stored image is the glyph on transparency, for clients that only show images.
    const image = await readLink(1, plain.id);
    assert.equal(image.status, 200);
    const { data } = await sharp(Buffer.from(await image.arrayBuffer()))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(data[3], 0);
  }
  assert.equal(
    (
      await preset(0, plainPreset, plainIcon, {
        icon: "HouseIcon",
        color: null,
        glyphColor: "#c62a36",
      })
    ).status,
    200,
  );
  assert.equal((await listed())?.iconGlyph?.color, "#C62A36");
  const adminLinks = (
    (await (await call(0, "/admin/apps")).json()) as {
      id: string;
      links: { id: string; iconPreset: unknown }[];
    }[]
  )
    .find((entry) => entry.id === appId)
    ?.links.find((link) => link.id === plain.id);
  assert.deepEqual(adminLinks?.iconPreset, {
    icon: "HouseIcon",
    color: null,
    glyphColor: "#C62A36",
  });
  // Switching to a background drops the in-place glyph.
  const tinted = (await linkIcon(plain.id))!;
  assert.equal((await preset(0, plainPreset, tinted, home)).status, 200);
  assert.equal((await listed())?.iconGlyph, null);

  // Deleting the app expires its links' icons too.
  const doomed = await db.applicationLink.create({
    data: { applicationId: appId, label: "暫時", url: "https://later.example/", position: 2 },
  });
  assert.equal((await preset(0, linkPath(doomed.id, "/preset"), null, home)).status, 200);
  const doomedIcon = (await linkIcon(doomed.id))!;
  const appRecord = await db.application.findUniqueOrThrow({ where: { id: appId } });
  await db.$transaction((tx) => deleteApplicationRecord(tx, appRecord));
  await cleanIconObjects(db, controlled);
  assert.equal(await db.applicationIconObject.count({ where: { applicationId: appId } }), 0);
  assert.equal(await storage.read({ id: doomedIcon, applicationId: appId }), null);

  console.log(
    "Icons: real private S3, bounded raster conversion, presets, link icons, authorization, CAS, atomic quotas and durable cleanup passed.",
  );
} finally {
  holdPut = null;
  await db.application.deleteMany({ where: { id: appId } });
  const recorded = await db.applicationIconObject.findMany({ where: { applicationId: appId } });
  for (const object of recorded) objects.add(object.id);
  for (const id of objects) await storage.remove({ id, applicationId: appId });
  await db.applicationIconObject.deleteMany({ where: { applicationId: appId } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.role.deleteMany({ where: { OR: [{ id: roleId }, { key: `${prefix}-x` }] } });
  await db.$disconnect();
  if (bucketCreated) await s3.send(new DeleteBucketCommand({ Bucket: prefix }));
  s3.destroy();
}

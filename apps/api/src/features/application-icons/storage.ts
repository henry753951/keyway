import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";

export const maxIconBytes = 2 * 1024 * 1024;
const maxStoredBytes = 128 * 1024;
export class IconError extends Error {
  readonly code: "invalid_icon" | "icon_too_large" | "unsupported_icon";
  constructor(code: IconError["code"]) {
    super(code);
    this.code = code;
  }
}

/**
 * Reject documents before invoking a decoder. An opaque, roughly square image is a finished app
 * icon and fills the whole tile (the tile rounds its corners); anything else (a transparent
 * logo, a wide wordmark) keeps its aspect ratio inside a transparent margin.
 */
export async function processIcon(input: Buffer): Promise<Buffer> {
  if (input.length > maxIconBytes) throw new IconError("icon_too_large");
  const raster =
    input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    input.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
    (input.toString("ascii", 0, 4) === "RIFF" && input.toString("ascii", 8, 12) === "WEBP");
  if (!raster) throw new IconError("unsupported_icon");
  try {
    const image = sharp(input, { failOn: "warning", limitInputPixels: 16_000_000 });
    const meta = await image.metadata();
    // APNG has an acTL chunk; Sharp's page metadata also detects animated WebP.
    let apng = false;
    if (meta.format === "png") {
      for (let offset = 8; offset + 12 <= input.length; offset += 12 + input.readUInt32BE(offset)) {
        if (input.toString("ascii", offset + 4, offset + 8) === "acTL") apng = true;
      }
    }
    if (
      !meta.format ||
      !["jpeg", "png", "webp"].includes(meta.format) ||
      (meta.pages ?? 1) > 1 ||
      apng
    )
      throw new IconError("unsupported_icon");
    const ratio = (meta.width ?? 1) / (meta.height ?? 1);
    const fullTile = ratio >= 0.8 && ratio <= 1.25 && (await image.clone().stats()).isOpaque;
    const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
    const fitted = fullTile
      ? image.rotate().resize(128, 128, { fit: "cover" })
      : image
          .rotate()
          .resize(112, 112, { fit: "contain", background: transparent })
          .extend({ top: 8, bottom: 8, left: 8, right: 8, background: transparent });
    const output = await fitted.webp({ quality: 82 }).timeout({ seconds: 5 }).toBuffer();
    if (output.length > maxStoredBytes) throw new IconError("icon_too_large");
    return output;
  } catch (error) {
    if (error instanceof IconError) throw error;
    throw new IconError("invalid_icon");
  }
}

const key = (object: { id: string; applicationId: string }) =>
  `applications/${object.applicationId}/${object.id}.webp`;

export function createIconStorage(config: Config) {
  if (!config.S3_BUCKET || !config.S3_ACCESS_KEY_ID || !config.S3_SECRET_ACCESS_KEY) return null;
  const client = new S3Client({
    region: config.S3_REGION,
    ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    maxAttempts: 1,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    },
  });
  return {
    async put(object: { id: string; applicationId: string }, body: Buffer) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.S3_BUCKET,
          Key: key(object),
          Body: body,
          ContentType: "image/webp",
        }),
        { abortSignal: AbortSignal.timeout(5000) },
      );
    },
    async read(object: { id: string; applicationId: string }): Promise<Uint8Array | null> {
      try {
        const result = await client.send(
          new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key(object) }),
          { abortSignal: AbortSignal.timeout(5000) },
        );
        if (!result.Body) return null;
        const reader = result.Body.transformToWebStream().getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > maxStoredBytes) throw new Error("Stored icon is too large");
            chunks.push(value);
          }
          return new Uint8Array(Buffer.concat(chunks));
        } finally {
          await reader.cancel();
          reader.releaseLock();
        }
      } catch (error) {
        if (error && typeof error === "object" && "name" in error && error.name === "NoSuchKey")
          return null;
        throw error;
      }
    },
    async remove(object: { id: string; applicationId: string }) {
      await client.send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET, Key: key(object) }), {
        abortSignal: AbortSignal.timeout(5000),
      });
    },
  };
}
export type IconStorage = NonNullable<ReturnType<typeof createIconStorage>>;

/** Durable bounded cleanup: retry failures, and never delete an object an app or link still uses. */
export async function cleanIconObjects(db: Db, storage: IconStorage, limit = 20) {
  for (let index = 0; index < limit; index++) {
    const [object] = await db.$queryRaw<{ id: string; applicationId: string }[]>`
      UPDATE "ApplicationIconObject" SET "expiresAt" = NOW() + INTERVAL '5 minutes'
      WHERE "id" = (
        SELECT o."id" FROM "ApplicationIconObject" o
        WHERE o."expiresAt" <= NOW()
          AND NOT EXISTS (SELECT 1 FROM "Application" a WHERE a."iconId" = o."id")
          AND NOT EXISTS (SELECT 1 FROM "ApplicationLink" l WHERE l."iconId" = o."id")
        ORDER BY o."expiresAt", o."id" LIMIT 1 FOR UPDATE SKIP LOCKED
      ) RETURNING "id", "applicationId"`;
    if (!object) break;
    try {
      await storage.remove(object);
      await db.applicationIconObject.delete({ where: { id: object.id } });
    } catch {
      process.stderr.write("Keyway icon cleanup will retry.\n");
    }
  }
}

export function startIconCleanup(
  db: Db,
  config: Config,
  coordination?: JobCoordination,
): ScheduledJob | undefined {
  const storage = createIconStorage(config);
  if (!storage) return undefined;
  return every(
    "Keyway icon cleanup",
    60_000,
    () => cleanIconObjects(db, storage),
    exclusive(coordination),
  );
}

import { randomBytes } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Replaces a file so readers see the old or the new contents, never a part, and a crash leaves
 * one of them on disk: a uniquely named temporary file, flushed before the rename, and the
 * directory flushed after it.
 */
export async function writeAtomically(path: string, contents: string, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  const file = await open(temporary, "wx", mode);
  try {
    await file.writeFile(contents);
    // Preserve the intended sharing mode even with a restrictive process umask.
    await file.chmod(mode);
    await file.sync();
  } catch (error) {
    await file.close();
    await rm(temporary, { force: true });
    throw error;
  }
  await file.close();
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  const directory = await open(dirname(path), "r").catch(() => null);
  // Not every platform can flush a directory; the rename itself is already atomic.
  await directory?.sync().catch(() => undefined);
  await directory?.close();
}

import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { minimalChildEnv } from "../lib/child-env.ts";

const require = createRequire(import.meta.url);
const schemaDir = join(
  dirname(require.resolve("@authenio/samlify-validate-with-xmllint")),
  "schemas",
);
const schema = join(schemaDir, "saml-schema-protocol-2.0.xsd");

export const MAX_SAML_XML_BYTES = 65_536;
/** xmllint processes at once, and requests allowed to wait for one; the rest get a 503. */
const MAX_RUNNING = 4;
const MAX_WAITING = 32;
const TIMEOUT_MS = 3_000;

/** Every validator slot and its queue are taken; the caller should answer 503. */
export class SamlValidatorBusy extends Error {}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Byte-level gate in front of every XML parser: UTF-8 only (no BOM, NUL or invalid
 * sequence, no other declared encoding) and no markup declaration other than comments and
 * CDATA, so no DOCTYPE, entity or other DTD content can reach libxml2 in any encoding.
 */
export function acceptableSamlXml(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.length > MAX_SAML_XML_BYTES) return false;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return false;
  if (bytes.includes(0)) return false;
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    return false;
  }
  // samlify hands the validator an already decoded string; U+FFFD marks bytes it could not
  // decode (or a lone surrogate), so the original was not clean UTF-8.
  if (text.includes("�")) return false;
  for (let at = text.indexOf("<!"); at >= 0; at = text.indexOf("<!", at + 2))
    if (!text.startsWith("<!--", at) && !text.startsWith("<![CDATA[", at)) return false;
  if (text.startsWith("<?xml")) {
    const end = text.indexOf("?>");
    if (end < 0) return false;
    const encoding = /\bencoding\s*=\s*["']([^"']*)["']/.exec(text.slice(0, end))?.[1];
    if (encoding !== undefined && !/^utf-?8$/i.test(encoding)) return false;
  }
  return true;
}

let running = 0;
const waiting: Array<() => void> = [];
const busySignal = new AsyncLocalStorage<{ busy: boolean }>();

/** Waits for one of the validator slots; the returned release is safe to call twice. */
async function takeSlot(): Promise<() => void> {
  if (running < MAX_RUNNING) running++;
  else if (waiting.length >= MAX_WAITING) {
    const signal = busySignal.getStore();
    if (signal) signal.busy = true;
    throw new SamlValidatorBusy("SAML XML validator busy");
  } else await new Promise<void>((resolve) => waiting.push(resolve));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = waiting.shift();
    // A waiting request inherits the slot; otherwise it is freed.
    if (next) next();
    else running--;
  };
}

/**
 * Runs SAML parsing that may call validateSamlXml. samlify replaces validator errors with
 * its own, so a full queue is reported here as SamlValidatorBusy instead of invalid XML.
 */
export async function withValidatorBusySignal<T>(work: () => Promise<T>): Promise<T> {
  const signal = { busy: false };
  try {
    return await busySignal.run(signal, work);
  } catch (error) {
    if (signal.busy) throw new SamlValidatorBusy("SAML XML validator busy");
    throw error;
  }
}

/** Validator slots in use and requests waiting for one (for tests and diagnostics). */
export const validatorLoad = () => ({ running, waiting: waiting.length });

export async function validateSamlXml(xml: string): Promise<string> {
  const bytes = Buffer.from(xml, "utf8");
  if (!acceptableSamlXml(bytes)) throw new Error("Invalid SAML XML");
  const release = await takeSlot();
  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn("xmllint", ["--nonet", "--noout", "--schema", schema, "-"], {
        cwd: schemaDir,
        env: minimalChildEnv(),
        stdio: ["pipe", "ignore", "ignore"],
      });
      const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
      child.stdin.on("error", () => {});
      child.once("error", () => {
        clearTimeout(timer);
        reject(new Error("SAML XML validator unavailable"));
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve("VALID");
        else reject(new Error("Invalid SAML XML"));
      });
      child.stdin.end(bytes);
    });
  } finally {
    release();
  }
}

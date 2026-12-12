/**
 * Environment for helper processes (xmllint, openssl): enough to find the binary, never the
 * service's own secrets (database URL, signing and encryption keys, storage credentials).
 */
export function minimalChildEnv(): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", LANG: "C" };
}

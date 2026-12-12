// The throwaway database scripts/test-integration.sh (or scripts/test-e2e.sh) created for this
// file. The runner names it in KEYWAY_TEST_DATABASE; anything else is refused, so a stray
// DATABASE_URL (the dev database, a production URL in the shell) never reaches the test's writes.
export function testDatabaseUrl(): URL {
  const marker = process.env.KEYWAY_TEST_DATABASE;
  if (!marker || !process.env.DATABASE_URL)
    throw new Error("Run this through scripts/test-integration.sh (bun run test:integration)");
  const url = new URL(process.env.DATABASE_URL);
  const name = url.pathname.slice(1);
  if (name !== marker) throw new Error(`DATABASE_URL is not the test database ${marker}`);
  if (!/^keyway_[a-z0-9_]+_test$/.test(name))
    throw new Error("Only a throwaway keyway_*_test database is allowed");
  if (!["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))
    throw new Error("The test database must be on a loopback address");
  return url;
}

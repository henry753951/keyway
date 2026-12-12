import assert from "node:assert/strict";
import test from "node:test";
import { collectGithub, InventoryError } from "../src/features/inventory/providers.ts";

const signal = new AbortController().signal;
test("GitHub roster reads all pages and stable member/team IDs without writes", async () => {
  const calls: string[] = [];
  const send = (async (input, init) => {
    const url = new URL(String(input));
    calls.push(`${init?.method} ${url.pathname}?${url.searchParams}`);
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(init?.method, "GET");
    if (url.pathname.endsWith("/teams")) return Response.json([{ slug: "research" }]);
    if (url.pathname.includes("/teams/")) return Response.json([{ id: 101, login: "renamed" }]);
    return Response.json(
      url.searchParams.get("page") === "1"
        ? Array.from({ length: 100 }, (_, index) => ({
            id: index + 1,
            login: `member-${index + 1}`,
          }))
        : [{ id: 101, login: "renamed" }],
    );
  }) as typeof fetch;
  const snapshot = await collectGithub("example-org", "fixture-only", signal, send);
  assert.equal(snapshot.members.length, 101);
  assert.deepEqual(
    snapshot.members.find((member) => member.id === "101"),
    { id: "101", login: "renamed", profileUrl: "https://github.com/renamed", teams: ["research"] },
  );
  assert.equal(calls.length, 4);
});

test("provider rate limits and invalid responses cannot publish a partial snapshot", async () => {
  await assert.rejects(
    collectGithub(
      "example-org",
      "fixture-only",
      signal,
      (async () =>
        new Response("do-not-log", {
          status: 429,
          headers: { "retry-after": "600" },
        })) as typeof fetch,
    ),
    (error: unknown) =>
      error instanceof InventoryError && error.code === "rate_limited" && error.retryAfter === 600,
  );
});

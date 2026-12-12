import assert from "node:assert/strict";
import test from "node:test";
import { configuredProviders, ProviderError } from "../src/features/auth/oauth.ts";
import { readConfig } from "../src/lib/config.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/portal_test",
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "01234567890123456789012345678901",
  GITHUB_CLIENT_ID: "github-client",
  GITHUB_CLIENT_SECRET: "github-secret",
});

/** Stands in for GitHub: a token endpoint and a user endpoint. */
function fakeGitHub(user: unknown) {
  const calls: { url: string; body: string }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = init?.body ? String(init.body) : "";
    calls.push({ url, body });
    if (url === "https://github.com/login/oauth/access_token")
      return Response.json({ access_token: "gho_test", token_type: "bearer", scope: "" });
    if (url === "https://api.github.com/user") return Response.json(user);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

test("only providers with both a client ID and secret are enabled", () => {
  const providers = configuredProviders(config);
  assert.deepEqual([...providers.keys()], ["github"]);
});

test("the authorization URL carries state, PKCE S256 and the exact redirect URI", async () => {
  const github = configuredProviders(config).get("github")!;
  const url = await github.authorizationUrl(
    "state-1",
    "verifier-verifier-verifier-verifier-verifier",
  );
  assert.equal(url.origin + url.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(url.searchParams.get("state"), "state-1");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.ok(url.searchParams.get("code_challenge"));
  assert.equal(
    url.searchParams.get("redirect_uri"),
    "http://localhost:5174/api/v1/auth/oauth/github/callback",
  );
  assert.equal(url.searchParams.has("scope"), false);
});

test("a callback exchanges the code with the verifier and returns the stable ID", async () => {
  const { calls, fetcher } = fakeGitHub({ id: 42, login: "octo" });
  const github = configuredProviders(config, fetcher).get("github")!;
  const callback = new URL(
    "http://localhost:5174/cb?code=abc&state=state-1&iss=https%3A%2F%2Fgithub.com%2Flogin%2Foauth",
  );
  const profile = await github.profileFromCallback(callback, "state-1", "the-verifier");
  assert.deepEqual(profile, { id: "42", username: "octo" });
  const token = calls.find((call) => call.url.endsWith("/access_token"));
  assert.match(token?.body ?? "", /code_verifier=the-verifier/);
  assert.match(token?.body ?? "", /code=abc/);
});

test("an unexpected GitHub issuer is rejected before exchanging the code", async () => {
  const { calls, fetcher } = fakeGitHub({ id: 42, login: "octo" });
  const github = configuredProviders(config, fetcher).get("github")!;
  await assert.rejects(
    github.profileFromCallback(
      new URL("http://localhost:5174/cb?code=abc&state=state-1&iss=https%3A%2F%2Fexample.com"),
      "state-1",
      "the-verifier",
    ),
    ProviderError,
  );
  assert.equal(calls.length, 0);
});

test("a state mismatch or an unexpected profile is a provider error", async () => {
  const { fetcher } = fakeGitHub({ login: "no-id" });
  const github = configuredProviders(config, fetcher).get("github")!;
  await assert.rejects(
    github.profileFromCallback(new URL("http://x/cb?code=abc&state=other"), "state-1", "v"),
    ProviderError,
  );
  await assert.rejects(
    github.profileFromCallback(new URL("http://x/cb?code=abc&state=state-1"), "state-1", "v"),
    ProviderError,
  );
});

import { afterAll, beforeEach, expect, test } from "bun:test";

// A minimal WebAuthn surface: enough to see when get() is called and with which challenge.
class FakeCredential {
  constructor(readonly id: string) {}
  toJSON() {
    return { id: this.id, rawId: this.id, type: "public-key", response: {} };
  }
  getClientExtensionResults() {
    return {};
  }
}
const calls: { publicKey: { challenge: string }; mediation?: string }[] = [];
let answer: () => Promise<unknown> = async () => new FakeCredential("cred-1");
// Restored afterwards: other test files render without a `window`.
const hadWindow = "window" in globalThis;
const hadCredential = "PublicKeyCredential" in globalThis;
Object.assign(globalThis, {
  window: { isSecureContext: true },
  PublicKeyCredential: Object.assign(FakeCredential, {
    parseRequestOptionsFromJSON: (options: unknown) => options,
    parseCreationOptionsFromJSON: (options: unknown) => options,
    isConditionalMediationAvailable: async () => true,
  }),
});
Object.defineProperty(globalThis.navigator, "credentials", {
  configurable: true,
  value: {
    get: (request: { publicKey: { challenge: string }; mediation?: string }) => {
      calls.push(request);
      return answer();
    },
  },
});

const fetched: string[] = [];
const verified: { path: string; challengeId: string }[] = [];
let issuedCount = 0;
const me = {
  id: "u1",
  username: "member",
  email: "member@example.test",
  displayName: "Member",
  status: "ACTIVE",
  roles: [],
  recoveryRequired: false,
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const originalFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
  const globals = globalThis as Record<string, unknown>;
  if (!hadWindow) delete globals.window;
  if (!hadCredential) delete globals.PublicKeyCredential;
  Reflect.deleteProperty(globalThis.navigator, "credentials");
});

const { loginWithPasskey, reverifyWithPasskey, refusedWithoutSheet, conditionalPasskeyLogin } =
  await import("../src/features/auth/lib/passkeys");
const { createChallengeCache, CHALLENGE_USABLE_MS } =
  await import("../src/features/auth/lib/passkey-challenge");

beforeEach(() => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).replace("/api/v1", "");
    if (path.endsWith("/options")) {
      fetched.push(path);
      issuedCount += 1;
      return json({
        challengeId: `${path}#${issuedCount}`,
        options: { challenge: `c-${issuedCount}` },
      });
    }
    const body = JSON.parse(String(init?.body)) as { challengeId: string };
    verified.push({ path, challengeId: body.challengeId });
    return path.startsWith("/me/reauth")
      ? json({ userId: "u1", recentUntil: new Date().toISOString() })
      : json(me);
  }) as typeof fetch;
  calls.length = 0;
  fetched.length = 0;
  verified.length = 0;
  answer = async () => new FakeCredential("cred-1");
});

test("a ready challenge reaches navigator.credentials.get() synchronously inside the click", async () => {
  const ready = { challengeId: "ready-1", options: { challenge: "prefetched" } };
  const ceremony = loginWithPasskey(ready);
  // Nothing has been awaited yet: the browser already has the request.
  expect(calls).toHaveLength(1);
  expect(calls[0]?.publicKey.challenge).toBe("prefetched");
  expect(calls[0]?.mediation).toBeUndefined();
  expect(fetched).toHaveLength(0);
  await expect(ceremony).resolves.toEqual(me);
  expect(verified).toEqual([{ path: "/auth/passkey/verify", challengeId: "ready-1" }]);
});

test("without a ready challenge it is fetched first, then used once", async () => {
  const ceremony = loginWithPasskey(null);
  expect(calls).toHaveLength(0);
  await ceremony;
  expect(fetched).toEqual(["/auth/passkey/options"]);
  expect(calls).toHaveLength(1);
  expect(verified[0]?.challengeId).toStartWith("/auth/passkey/options#");
});

test("re-verification also starts get() synchronously with a ready challenge", async () => {
  const ceremony = reverifyWithPasskey({ challengeId: "r-1", options: { challenge: "ready" } });
  expect(calls).toHaveLength(1);
  await ceremony;
  expect(fetched).toHaveLength(0);
  expect(verified).toEqual([{ path: "/me/reauth/passkey/verify", challengeId: "r-1" }]);
});

test("autofill resolves null when aborted, and never verifies", async () => {
  const controller = new AbortController();
  answer = () =>
    new Promise((_, reject) =>
      controller.signal.addEventListener("abort", () =>
        queueMicrotask(() => reject(new DOMException("aborted", "AbortError"))),
      ),
    );
  const pending = conditionalPasskeyLogin(controller.signal);
  await Bun.sleep(0);
  expect(calls[0]?.mediation).toBe("conditional");
  controller.abort();
  await expect(pending).resolves.toBeNull();
  expect(verified).toHaveLength(0);
});

test("autofill with a challenge fetched ahead registers the request without a fetch", async () => {
  const controller = new AbortController();
  answer = () => new Promise(() => {});
  void conditionalPasskeyLogin(controller.signal, {
    challengeId: "a-1",
    options: { challenge: "prefetched" },
  });
  await Bun.sleep(0);
  expect(fetched).toHaveLength(0);
  expect(calls[0]?.mediation).toBe("conditional");
  controller.abort();
});

test("only an instant refusal counts as the browser declining to open the sheet", () => {
  const refused = new DOMException("denied", "NotAllowedError");
  expect(refusedWithoutSheet(refused, 40)).toBe(true);
  expect(refusedWithoutSheet(new DOMException("aborted", "AbortError"), 40)).toBe(true);
  expect(refusedWithoutSheet(refused, 5_000)).toBe(false);
  expect(refusedWithoutSheet(new DOMException("x", "SecurityError"), 40)).toBe(false);
  expect(refusedWithoutSheet(new Error("network"), 40)).toBe(false);
});

test("the challenge cache hands each challenge to one ceremony and drops stale ones", async () => {
  let clock = 1_000;
  let made = 0;
  const cache = createChallengeCache(
    async () => ({ challengeId: `c${++made}` }),
    () => clock,
  );
  expect(cache.take()).toBeNull();
  await Promise.all([cache.prime(), cache.prime()]);
  expect(made).toBe(1);
  await cache.prime();
  expect(made).toBe(1);
  expect(cache.take()).toEqual({ challengeId: "c1" });
  expect(cache.take()).toBeNull();

  await cache.prime();
  clock += CHALLENGE_USABLE_MS;
  expect(cache.ready()).toBe(false);
  expect(cache.take()).toBeNull();
  await cache.prime();
  expect(cache.take()).toEqual({ challengeId: "c3" });
});

test("a challenge still in flight when the cache is cleared is discarded", async () => {
  let release: (value: { challengeId: string }) => void = () => {};
  const cache = createChallengeCache(
    () => new Promise<{ challengeId: string }>((resolve) => (release = resolve)),
  );
  const priming = cache.prime();
  cache.clear();
  release({ challengeId: "late" });
  await priming;
  expect(cache.take()).toBeNull();
});

test("failed fetches leave the cache empty and retryable", async () => {
  let attempts = 0;
  const cache = createChallengeCache(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("offline");
    return { challengeId: "ok" };
  });
  await cache.prime();
  expect(cache.take()).toBeNull();
  await cache.prime();
  expect(cache.take()).toEqual({ challengeId: "ok" });
});

test("autofill the browser declines stays quiet", async () => {
  answer = async () => {
    throw new DOMException("not allowed", "NotAllowedError");
  };
  await expect(conditionalPasskeyLogin(new AbortController().signal)).resolves.toBeNull();
  expect(verified).toHaveLength(0);
});

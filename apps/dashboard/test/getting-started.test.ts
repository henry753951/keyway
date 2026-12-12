import { afterEach, expect, test } from "bun:test";
import { getOnboarding, saveOnboarding } from "../src/features/getting-started/client";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});

const initial = {
  version: 2,
  outcome: null,
  show: true,
  github: null,
  appRouteSuffix: null,
  appRouteInternalSuffix: null,
};

test("the launcher reads only the current account's progress and forwards cancellation", async () => {
  const { signal } = new AbortController();
  globalThis.fetch = async (path, options) => {
    expect(String(path)).toBe("/api/v1/me/onboarding");
    expect(options?.signal).toBe(signal);
    expect(options?.method ?? "GET").toBe("GET");
    return Response.json(initial);
  };
  expect(await getOnboarding(signal)).toEqual(initial);
});

test("the guide saves the displayed revision and respects a completion from another tab", async () => {
  for (const outcome of ["dismissed", "completed"] as const) {
    const body = { version: initial.version, outcome };
    globalThis.fetch = async (path, options) => {
      expect(String(path)).toBe("/api/v1/me/onboarding");
      expect(options?.method).toBe("PUT");
      expect(options?.credentials).toBe("same-origin");
      expect(JSON.parse(String(options?.body))).toEqual(body);
      return Response.json({ ...initial, show: false, outcome: "completed" });
    };
    expect((await saveOnboarding(body)).outcome).toBe("completed");
  }
});

test("failed, stale and incomplete progress writes never signal completion", async () => {
  for (const response of [
    Response.json({ error: "onboarding_version" }, { status: 409 }),
    Response.json({ error: "failed" }, { status: 500 }),
    Response.json(initial),
    Response.json({ ...initial, show: false, outcome: "completed", version: 3 }),
    Response.json({ ...initial, show: false, outcome: "dismissed" }),
  ]) {
    globalThis.fetch = async () => response;
    await expect(saveOnboarding({ version: 2, outcome: "completed" })).rejects.toThrow();
  }
});

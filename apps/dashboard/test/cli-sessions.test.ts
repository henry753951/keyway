import { afterEach, expect, test } from "bun:test";
import {
  cliSessionName,
  getCliSessions,
  revokeCliSession,
} from "../src/features/account/cli-sessions";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const session = {
  id: "6c1e3c4a-0000-4000-8000-000000000001",
  deviceLabel: "Lab terminal",
  createdAt: "2026-01-01T00:00:00Z",
  lastUsedAt: null,
  current: false,
};

test("my CLI sessions are separate from browser sessions and have a fallback label", async () => {
  const signal = new AbortController().signal;
  const calls: [string, RequestInit | undefined][] = [];
  globalThis.fetch = async (url, options) => {
    calls.push([String(url), options]);
    return Response.json({ items: [session] });
  };
  expect(await getCliSessions(signal)).toEqual([session]);
  expect(calls[0]![0]).toBe("/api/v1/me/cli-sessions");
  expect(calls[0]![1]?.signal).toBe(signal);
  expect(cliSessionName(session)).toBe(session.deviceLabel);
  expect(cliSessionName({ ...session, deviceLabel: null })).toBe("未命名的 CLI");
  expect(cliSessionName({ ...session, deviceLabel: " " })).toBe("未命名的 CLI");
});

test("revoke addresses only the chosen CLI sign-in and rejects an invalid response", async () => {
  const calls: [string, RequestInit | undefined][] = [];
  globalThis.fetch = async (url, options) => {
    calls.push([String(url), options]);
    return Response.json({ ok: true });
  };
  await revokeCliSession(session.id);
  expect(calls).toHaveLength(1);
  expect(calls[0]![0]).toBe("/api/v1/me/cli-sessions/" + session.id + "/revoke");
  expect(calls[0]![1]?.method).toBe("POST");
  expect(calls[0]![1]?.credentials).toBe("same-origin");
  expect(new Headers(calls[0]![1]?.headers).get("X-Requested-With")).toBe("XMLHttpRequest");
  globalThis.fetch = async () => Response.json({ ok: false });
  await expect(revokeCliSession(session.id)).rejects.toThrow("API 回應格式不符");
  globalThis.fetch = async () => Response.json({ error: "not_found" }, { status: 404 });
  await expect(revokeCliSession(session.id)).rejects.toMatchObject({ status: 404 });
});

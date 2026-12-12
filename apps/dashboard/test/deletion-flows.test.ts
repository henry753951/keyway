import { afterEach, expect, test } from "bun:test";
import {
  deleteUpstreamNetwork,
  upstreamNetworkDeletion,
  type GatewaySync,
  type NetworkDeletion,
} from "../src/features/app-routes/client";
import { networkDeletionLines } from "../src/features/app-routes/components/networks-view";
import { syncPending } from "../src/features/app-routes/lib/sync-status";
import {
  appDeletionLines,
  deleteApp,
  getAppDeletion,
  type AppDeletion,
} from "../src/features/catalog/app-deletion";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const id = "1d9e6d63-8a03-4d63-806b-97cb745a8b3c";
const routeId = "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11";

/** Records every call and answers each with the next body. */
function serve(...bodies: unknown[]) {
  const calls: { path: string; method: string }[] = [];
  globalThis.fetch = (async (path: string, options?: RequestInit) => {
    calls.push({ path: String(path), method: options?.method ?? "GET" });
    return Response.json(bodies.shift());
  }) as typeof fetch;
  return calls;
}

const bookmark: AppDeletion = {
  app: { id, slug: "docs", name: "Docs", type: "BOOKMARK" },
  route: null,
  linkedSignIn: null,
  signInFor: null,
  sso: null,
  links: 0,
  accessRoles: 0,
  directoryRoles: 0,
  preferences: 0,
  icon: false,
  warnings: [],
};

test("app deletion: the preview is read first, then the deletion is posted", async () => {
  const calls = serve(bookmark, { ok: true, gatewayVersion: null, removalPending: false });
  expect(await getAppDeletion(id)).toEqual(bookmark);
  expect(await deleteApp(id)).toEqual({ removalPending: false });
  expect(calls).toEqual([
    { path: `/api/v1/admin/apps/${id}/deletion`, method: "GET" },
    { path: `/api/v1/admin/apps/${id}/delete`, method: "POST" },
  ]);
});

test("app deletion: a bookmark is one confirmation; first-party apps take the hold step", () => {
  const plain = appDeletionLines(bookmark);
  expect(plain.hold).toBe(false);
  expect(plain.removed).toEqual(["應用「Docs」（docs）"]);

  const nas = appDeletionLines({
    ...bookmark,
    app: { ...bookmark.app, slug: "nas", name: "NAS", type: "OIDC" },
    sso: { protocol: "OIDC" },
    accessRoles: 2,
    preferences: 3,
    warnings: ["NAS 將無法再用 Keyway 登入。"],
  });
  expect(nas.hold).toBe(true);
  expect(nas.removed).toContain("2 個登入角色設定");
  expect(nas.removed).toContain("3 位成員的個人排序與釘選");
  expect(nas.removed.some((line) => line.includes("OIDC 設定與憑證"))).toBe(true);

  // A route signing in with the app stays, unlinked; a served route goes at once.
  const linked = appDeletionLines({
    ...bookmark,
    signInFor: { id: routeId, hostname: "grafana.apps.example.com" },
    route: { id: routeId, hostname: "docs.apps.example.com", served: true },
  });
  expect(linked.kept[0]).toContain("grafana.apps.example.com");
  expect(linked.removed).toContain("自架服務 docs.apps.example.com，立即從閘道移除");
  expect(linked.hold).toBe(true);
});

const preview: NetworkDeletion = {
  network: { id, cidr: "10.0.0.0/16", label: "內網", routes: 1 },
  unserved: [{ id: routeId, hostname: "notebook.apps.example.com" }],
};

test("network deletion: never refused, the preview lists the routes that stop being served", async () => {
  const calls = serve(preview, { ok: true, unserved: preview.unserved });
  expect(await upstreamNetworkDeletion(id)).toEqual(preview);
  await deleteUpstreamNetwork(id);
  expect(calls).toEqual([
    { path: `/api/v1/admin/app-routes/networks/${id}/deletion`, method: "GET" },
    { path: `/api/v1/admin/app-routes/networks/${id}/delete`, method: "POST" },
  ]);

  const used = networkDeletionLines(preview);
  expect(used.hold).toBe(true);
  expect(used.removed[1]).toContain("notebook.apps.example.com");
  expect(used.kept.at(-1)).toContain("目的地不在核准網段");

  const unused = networkDeletionLines({ ...preview, unserved: [] });
  expect(unused.hold).toBe(false);
  expect(unused.kept[0]).toContain("所有自架服務照常運作");
});

test("route pages re-read the status only while a gateway has yet to load the newest version", () => {
  const sync = (applied: number | null, online = true): GatewaySync => ({
    cursor: "c",
    configVersion: 4,
    configAt: null,
    generation: 1,
    agents: [
      {
        agentId: "gw",
        online,
        appliedVersion: applied,
        accessGeneration: 1,
        lastSeenAt: "2026-12-01T00:00:00.000Z",
        lastError: null,
        routeErrors: [],
        agentVersion: null,
      },
    ],
    notServed: [],
  });
  expect(syncPending(sync(3))).toBe(true);
  expect(syncPending(sync(4))).toBe(false);
  expect(syncPending(sync(3, false))).toBe(false);
  expect(syncPending({ ...sync(null), configVersion: null })).toBe(false);
});

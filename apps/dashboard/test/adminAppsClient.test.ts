import { afterEach, expect, test } from "bun:test";
import {
  createApplication,
  enableApplication,
  type CreateApplicationInput,
} from "../src/api/client";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const input = {
  slug: "lab-docs",
  name: "Lab Docs",
  description: "Research notes",
  category: "文件",
  type: "OIDC",
  url: "https://docs.example.org",
  oidcClientId: "docs-client",
  roles: ["member"],
  directoryRoles: ["admin"],
} satisfies CreateApplicationInput;

test("creates a draft using the generated OpenAPI request body and exact route", async () => {
  let seenPath = "";
  let seenOptions: RequestInit | undefined;
  globalThis.fetch = async (path, options) => {
    seenPath = String(path);
    seenOptions = options;
    return Response.json(
      {
        id: "app-1",
        slug: input.slug,
        name: input.name,
        description: input.description,
        category: input.category,
        type: input.type,
        url: input.url,
      },
      { status: 201 },
    );
  };

  const created = await createApplication(input);
  expect(seenPath).toBe("/api/v1/admin/apps");
  expect(seenOptions?.method).toBe("POST");
  expect(seenOptions?.credentials).toBe("same-origin");
  expect(JSON.parse(String(seenOptions?.body))).toEqual(input);
  expect(created.id).toBe("app-1");
});

test("enables an app only after the server confirms success", async () => {
  let seenPath = "";
  globalThis.fetch = async (path, options) => {
    seenPath = String(path);
    expect(options?.method).toBe("POST");
    return Response.json({ ok: true });
  };

  await enableApplication("app-1");
  expect(seenPath).toBe("/api/v1/admin/apps/app-1/enable");
});

test("reports server configuration and permission failures without claiming enablement", async () => {
  globalThis.fetch = async () =>
    Response.json({ error: "oidc_client_not_configured" }, { status: 400 });
  await expect(enableApplication("app-1")).rejects.toMatchObject({
    status: 400,
    code: "oidc_client_not_configured",
    message: "伺服器尚未配置對應的 OIDC client，無法啟用。",
  });

  globalThis.fetch = async () => Response.json({ error: "forbidden" }, { status: 403 });
  await expect(createApplication(input)).rejects.toMatchObject({
    status: 403,
    code: "forbidden",
  });
});

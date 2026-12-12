import { afterEach, expect, test } from "bun:test";
import { getUsers, updateUser, type UpdateUserInput } from "../src/api/client";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const input = {
  status: "DISABLED",
  roles: ["member"],
  expectedRoles: ["admin"],
} satisfies UpdateUserInput;

test("GET sends search and cursor and parses the next page", async () => {
  let path = "";
  globalThis.fetch = async (requestPath) => {
    path = String(requestPath);
    return Response.json({
      items: [
        {
          id: "user-1",
          username: "henry",
          email: "henry@example.org",
          displayName: "Henry",
          status: "ACTIVE",
          roles: ["admin"],
          passkeys: 2,
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      nextCursor: null,
      total: 1,
    });
  };
  const page = await getUsers("Henry Lab", "cursor-1");
  expect(path).toBe("/api/v1/admin/users?query=Henry+Lab&before=cursor-1");
  expect(page.items[0]?.username).toBe("henry");
  expect(page.items[0]?.passkeys).toBe(2);
  expect(page.total).toBe(1);
  expect(page.nextCursor).toBeNull();
});

test("GET sends the list filters and leaves defaults out", async () => {
  let path = "";
  globalThis.fetch = async (requestPath) => {
    path = String(requestPath);
    return Response.json({ items: [], nextCursor: null, total: 0 });
  };
  await getUsers("", undefined, undefined, { status: "PENDING", passkey: "no", sort: "name" });
  expect(path).toBe("/api/v1/admin/users?status=PENDING&passkey=no&sort=name");
});

test("PATCH uses the generated UpdateUser body and parses the updated user", async () => {
  let path = "";
  let options: RequestInit | undefined;
  globalThis.fetch = async (requestPath, requestOptions) => {
    path = String(requestPath);
    options = requestOptions;
    return Response.json({
      id: "user-1",
      username: "member1",
      email: "member@example.org",
      displayName: "Member One",
      status: "DISABLED",
      roles: ["member"],
    });
  };

  const updated = await updateUser("user-1", input);
  expect(path).toBe("/api/v1/admin/users/user-1");
  expect(options?.method).toBe("PATCH");
  expect(options?.credentials).toBe("same-origin");
  expect(JSON.parse(String(options?.body))).toEqual(input);
  expect(updated.status).toBe("DISABLED");
  expect(updated.roles).toEqual(["member"]);
});

test("409 last_admin reports the server guard and never retries", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ error: "last_admin" }, { status: 409 });
  };

  await expect(
    updateUser("user-1", { roles: ["member"], expectedRoles: ["admin"] }),
  ).rejects.toMatchObject({
    status: 409,
    code: "last_admin",
    message: "還需要另一位可登入的管理員，才能停用、移除管理權或重設驗證器。",
  });
  expect(calls).toBe(1);
});

test("400 not_activated reports that the person has not accepted the invite", async () => {
  globalThis.fetch = async () => Response.json({ error: "not_activated" }, { status: 400 });

  await expect(updateUser("user-1", { status: "ACTIVE" })).rejects.toMatchObject({
    status: 400,
    code: "not_activated",
    message: "對方還沒接受邀請，帳號無法直接啟用。",
  });
});

test("403 forbidden reports missing permission instead of asking for Passkey", async () => {
  globalThis.fetch = async () => Response.json({ error: "forbidden" }, { status: 403 });

  await expect(updateUser("user-1", { status: "DISABLED" })).rejects.toMatchObject({
    status: 403,
    code: "forbidden",
    message: "目前帳號沒有執行此操作的權限。",
  });
});

test("409 concurrent_change keeps expectedRoles unchanged and never retries a stale grant", async () => {
  const bodies: unknown[] = [];
  globalThis.fetch = async (_, options) => {
    bodies.push(JSON.parse(String(options?.body)));
    return Response.json({ error: "concurrent_change" }, { status: 409 });
  };
  const edit = {
    roles: ["member"],
    expectedRoles: ["admin", "member"],
  } satisfies UpdateUserInput;
  await expect(updateUser("user-1", edit)).rejects.toMatchObject({
    status: 409,
    code: "concurrent_change",
  });
  expect(bodies).toEqual([edit]);
});

import { expect, test } from "bun:test";
import {
  caProblem,
  connectFailure,
  fingerprintLines,
  normalizeDsmAddress,
  passwordProblem,
  shortFingerprint,
  ssoRows,
  usernameProblem,
} from "../src/features/nas/connection-model";

const sha = "ABCD".repeat(16);

test("an address becomes the https origin the server stores", () => {
  expect(normalizeDsmAddress("nas.local:5001")).toEqual({
    ok: true,
    origin: "https://nas.local:5001",
  });
  expect(normalizeDsmAddress(" https://nas.local:5001/ ")).toEqual({
    ok: true,
    origin: "https://nas.local:5001",
  });
  expect(normalizeDsmAddress("https://nas.local:443")).toEqual({
    ok: true,
    origin: "https://nas.local",
  });
  expect(normalizeDsmAddress("192.168.1.10:5001")).toEqual({
    ok: true,
    origin: "https://192.168.1.10:5001",
  });
});

test("addresses with a path, credentials, plain http or nothing are refused in words", () => {
  for (const value of [
    "",
    "   ",
    "http://nas.local",
    "https://nas.local/web",
    "a@b.local",
    "nas.local?x=1",
  ]) {
    const result = normalizeDsmAddress(value);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
  }
});

test("a fingerprint reads as groups of four, four groups a line", () => {
  const lines = fingerprintLines(sha);
  expect(lines).toHaveLength(4);
  expect(lines[0]).toHaveLength(4);
  expect(lines[0]![0]).toBe("ABCD");
  expect(shortFingerprint(sha)).toBe("ABCD ABCD … ABCD ABCD");
  expect(shortFingerprint(null)).toBeNull();
});

test("each stable code lands at the step and field it concerns", () => {
  expect(connectFailure("nas_login_failed", "save")).toEqual({
    step: "account",
    field: "password",
    message: "帳號或密碼不正確。",
  });
  expect(connectFailure("nas_two_factor_required", "save").field).toBe("username");
  expect(connectFailure("nas_certificate_changed", "save").step).toBe("trust");
  expect(connectFailure("nas_origin_invalid", "probe").step).toBe("address");
  // Network trouble belongs to the address step while looking up, the account step while saving.
  expect(connectFailure("nas_unavailable", "probe").step).toBe("address");
  expect(connectFailure("nas_timeout", "save").step).toBe("account");
  expect(connectFailure("nas_ip_blocked", "save")).toEqual({
    step: "account",
    message: "DSM 因登入失敗次數過多，封鎖了 Keyway 的位址，請稍後再試。",
  });
  expect(connectFailure("oidc_storage_key_missing", "save").step).toBe("account");
});

test("an unknown code never shows upstream text, only a generic line", () => {
  const unknown = connectFailure("something_from_dsm", "save");
  expect(unknown).toEqual({ step: "account", message: "暫時無法完成，請稍後再試。" });
  expect(connectFailure(null, "probe").step).toBe("address");
});

test("every failure message is one line", () => {
  const codes = [
    "nas_origin_invalid",
    "nas_address_refused",
    "nas_unavailable",
    "nas_timeout",
    "nas_invalid_response",
    "nas_response_limit",
    "nas_certificate_changed",
    "nas_certificate_untrusted",
    "nas_ca_invalid",
    "nas_login_failed",
    "nas_account_disabled_on_nas",
    "nas_permission_denied",
    "nas_two_factor_required",
    "nas_ip_blocked",
    "nas_password_expired",
    "nas_not_administrator",
    "nas_group_missing",
    "nas_managed_by_environment",
    "nas_not_connected",
    "oidc_storage_key_missing",
    "nas_secret_unreadable",
    "rate_limited",
  ];
  for (const code of codes) {
    const { message } = connectFailure(code, "save");
    expect(message).not.toContain("\n");
    expect(message).toMatch(/[。]$/);
  }
});

test("inputs are checked the way the server checks them", () => {
  expect(usernameProblem("  ")).toBe("請輸入 DSM 帳號。");
  expect(usernameProblem("a".repeat(65))).toBe("帳號最多 64 個字元。");
  expect(passwordProblem("short")).toBe("密碼至少需要 16 個字元。");
  expect(passwordProblem("a".repeat(128))).toBe("密碼最多 127 個字元。");
  expect(passwordProblem("a".repeat(16) + "\u0007")).toBe("密碼不能含控制字元。");
  expect(passwordProblem("a".repeat(16))).toBeNull();
  expect(caProblem("")).toBe("請貼上 CA 憑證。");
  expect(caProblem("not a certificate")).toBe("請貼上 PEM 格式的 CA 憑證。");
});

test("SSO values for DSM skip the ones that are not set", () => {
  const rows = ssoRows({
    issuer: "https://keyway.example",
    discoveryUrl: "https://keyway.example/.well-known/openid-configuration",
    clientId: "nas",
    redirectUri: null,
    scopes: "openid profile email",
    usernameClaim: "preferred_username",
  });
  expect(rows.map((row) => row.label)).toEqual(["探索網址", "用戶端 ID", "範圍", "使用者名稱欄位"]);
});

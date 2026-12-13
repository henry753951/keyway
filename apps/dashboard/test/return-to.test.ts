import { expect, test } from "bun:test";
import { dashboardContinuation, safeReturnTo } from "../src/lib/return-to";

const issuer = "https://login.example.org";

test("accepts only issuer interaction URLs", () => {
  expect(safeReturnTo("/interaction/abc123", issuer)).toBe(
    "https://login.example.org/interaction/abc123",
  );
  expect(safeReturnTo("/interaction/abc123?next=https://evil.example.org", issuer)).toBeNull();
  expect(safeReturnTo("https://login.example.org/interaction/abc123", issuer)).toBe(
    "https://login.example.org/interaction/abc123",
  );
  expect(safeReturnTo("/oidc/interaction/abc123", issuer)).toBeNull();
  expect(safeReturnTo("https://evil.example.org/interaction/abc123", issuer)).toBeNull();
  expect(safeReturnTo("//evil.example.org/interaction/abc123", issuer)).toBeNull();
  expect(safeReturnTo("/interaction/../admin", issuer)).toBeNull();
  expect(safeReturnTo("/interaction/%2F%2Fevil", issuer)).toBeNull();
  expect(safeReturnTo("javascript:alert(1)", issuer)).toBeNull();
});

test("accepts only known SAML and gateway continuation routes", () => {
  const portal = "https://login.example.org";
  const saml = "https://saml.example.org";
  const gateway = `${portal}/api/v1/gateway/authorize?route=11111111-2222-4333-8444-555555555555&returnTo=https%3A%2F%2Fresearch.example.org%2F&state=${"x".repeat(43)}`;
  expect(safeReturnTo(gateway, issuer, saml, portal)).toBe(gateway);
  expect(
    safeReturnTo(
      `${portal}/api/v1/gateway/authorize?route=11111111-2222-4333-8444-555555555555&returnTo=https://evil.example.org`,
      issuer,
      saml,
      portal,
    ),
  ).toBeNull();
  const samlRequest = `${saml}/sso/test-sp?SAMLRequest=abc&SigAlg=rsa&Signature=xyz`;
  expect(safeReturnTo(samlRequest, issuer, saml, portal)).toBe(samlRequest);
  expect(
    safeReturnTo(`${samlRequest}&next=https://evil.example.org`, issuer, saml, portal),
  ).toBeNull();
});

const portal = "https://keyway.example.test";
const route = "11111111-2222-4333-8444-555555555555";
const state = "s".repeat(43);
const gateway = `${portal}/api/v1/gateway/authorize?route=${route}&returnTo=https%3A%2F%2Fexample.apps.example.test%2F&state=${state}`;

test("the nested gateway login URL is decoded once and continues on the current Keyway origin", () => {
  const login = new URL("/login", portal);
  login.searchParams.set("returnTo", gateway);
  const next = login.searchParams.get("returnTo");
  expect(safeReturnTo(next, issuer, undefined, portal)).toBe(gateway);
  expect(safeReturnTo(encodeURIComponent(gateway), issuer, undefined, portal)).toBeNull();
  expect(
    safeReturnTo(gateway.replace("keyway.", "accounts."), issuer, undefined, portal),
  ).toBeNull();
  const otherOrigin = "https://accounts.example.test";
  const otherHost = gateway.replace(portal, otherOrigin);
  expect(safeReturnTo(otherHost, issuer, undefined, otherOrigin)).toBe(otherHost);
});

test("gateway continuations require exactly route UUID, returnTo and state on the trusted endpoint", () => {
  const invalid = [
    gateway.replace(`route=${route}`, "app=example"),
    gateway.replace(`route=${route}`, "route="),
    gateway.replace(`route=${route}`, "route=example"),
    gateway.replace(`route=${route}`, "route=11111111-2222-3333-4444-555555555555"),
    gateway.replace("returnTo=https%3A%2F%2Fexample.apps.example.test%2F", "returnTo="),
    `${gateway}&app=example`,
    `${gateway}&route=${route}`,
    `${gateway}&state=${state}`,
    `${gateway}&returnTo=https%3A%2F%2Fevil.test`,
    `${gateway}&next=%2F`,
    gateway.replace(`state=${state}`, "state="),
    gateway.replace(`state=${state}`, "state=short"),
    `${gateway}#fragment`,
    gateway.replace(portal, "https://evil.test"),
    gateway.replace(portal, "https://keyway.example.test.evil.test"),
    gateway.replace(portal, "https://user:password@keyway.example.test"),
    gateway.replace(portal, "//keyway.example.test"),
    gateway.replace("/gateway/authorize", "/gateway%2Fauthorize"),
    gateway.replace("/gateway/authorize", "/gateway/authorize/"),
  ];
  for (const target of invalid) expect(safeReturnTo(target, issuer, undefined, portal)).toBeNull();
});

test("accepts the issuer's CLI device page with at most one user code", () => {
  expect(safeReturnTo("/device", issuer)).toBe("https://login.example.org/device");
  expect(safeReturnTo("/device?user_code=BCDF-GHJK", issuer)).toBe(
    "https://login.example.org/device?user_code=BCDF-GHJK",
  );
  expect(safeReturnTo("/device?user_code=A&user_code=B", issuer)).toBeNull();
  expect(safeReturnTo("/device?next=https://evil.example.org", issuer)).toBeNull();
  expect(safeReturnTo("/device?user_code=%3Cscript%3E", issuer)).toBeNull();
  expect(safeReturnTo("/device/abc", issuer)).toBeNull();
  expect(safeReturnTo("https://evil.example.org/device", issuer)).toBeNull();
});

test("device approval returns only to the configured issuer and a fixed device list", () => {
  const device = "/device?user_code=BCDF-GHJK&from=devices";
  expect(safeReturnTo(device, issuer)).toBe(new URL(device, issuer).href);
  for (const raw of [
    "/device?from=devices&from=devices",
    "/device?from=https://other.example",
    "/device?from=devices&next=/admin",
    "/device?user_code=abc#next",
    "https://accounts.example.org/device?from=devices",
    "https://user@login.example.org/device",
  ])
    expect(safeReturnTo(raw, issuer)).toBeNull();
  expect(safeReturnTo(device, "", undefined, "https://login.example.org")).toBeNull();
});

test("portable dashboard resumes a same-origin login without build-time issuer settings", () => {
  const origin = "https://portal.example.org";
  const login = (target: string) => ({
    origin,
    search: "?" + new URLSearchParams({ returnTo: target }),
  });
  const interaction = origin + "/interaction/AB12_cd-3";
  expect(dashboardContinuation(login(interaction))).toBe(interaction);
  expect(dashboardContinuation(login(interaction), "", "")).toBe(interaction);
  expect(dashboardContinuation(login("/interaction/AB12_cd-3"))).toBe(interaction);
  expect(dashboardContinuation(login("/device?user_code=A"))).toBe(origin + "/device?user_code=A");
  expect(dashboardContinuation(login("/sso/demo?SAMLRequest=a&SigAlg=b&Signature=c"))).toBe(
    origin + "/sso/demo?SAMLRequest=a&SigAlg=b&Signature=c",
  );
  expect(dashboardContinuation({ origin, search: "" })).toBeNull();
  expect(
    dashboardContinuation({ origin, search: login(interaction).search + "&returnTo=/device" }),
  ).toBeNull();
  for (const bad of [
    issuer + "/interaction/abc",
    "//elsewhere.example.org/interaction/abc",
    "/admin",
    interaction + "?next=/admin",
    interaction + "#fragment",
    "/interaction/abc%2Fevil",
  ]) {
    expect(dashboardContinuation(login(bad))).toBeNull();
  }
  expect(dashboardContinuation(login(interaction), issuer)).toBeNull();
  expect(dashboardContinuation(login(issuer + "/interaction/abc"), issuer)).toBe(
    issuer + "/interaction/abc",
  );
});

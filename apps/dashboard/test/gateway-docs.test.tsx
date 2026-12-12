import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { trailFor } from "../src/app/navigation";
import { canOpenRoute, routeLabel } from "../src/app/routes";
import { GatewayDocsPage } from "../src/features/integration-docs/gateway-docs-page";
import { claimRows, headerRows, samples } from "../src/features/integration-docs/reference";

const example = (file: string) =>
  readFileSync(
    new URL(`../../../examples/gateway-identity/${file}`, import.meta.url),
    "utf8",
  ).trim();

test("應用整合 is a second-level page of 應用路由 for members and admins", () => {
  expect(routeLabel("/docs/gateway")).toBe("應用整合");
  // Under 應用路由 in whichever context one reads it from.
  expect(trailFor("/docs/gateway", "workspace").at(-2)?.href).toBe("/services/routes");
  expect(trailFor("/docs/gateway", "console").at(-2)?.href).toBe("/admin/routes");
  expect(canOpenRoute("/docs/gateway", ["member"])).toBe(true);
  expect(canOpenRoute("/docs/gateway", ["admin"])).toBe(true);
  expect(canOpenRoute("/docs/gateway", [])).toBe(false);
  expect(canOpenRoute("/docs/gateway", ["guest"])).toBe(false);
});

test("the page renders every section, the reference tables and a table of contents", () => {
  const html = renderToStaticMarkup(<GatewayDocsPage />);
  for (const title of [
    "概覽",
    "運作方式",
    "收到的標頭",
    "身分簽章（JWS）驗證",
    "Claims",
    "程式碼範例",
    "金鑰輪替",
    "安全須知",
    "範例應用",
    "疑難排解",
  ])
    expect(html).toContain(`>${title}</h2>`);
  for (const id of ["overview", "headers", "claims", "examples", "troubleshooting"])
    expect(html).toContain(`href="#${id}"`);
  expect(html).toContain('aria-label="本頁內容"');
  for (const row of [...headerRows, ...claimRows]) expect(html).toContain(row.name);
  expect(html).toContain("https://keyway.example.com/.well-known/keyway-gateway-keys.json");
  expect(html).toContain('href="https://example.apps.example.com/"');
  // The first tab (Node.js) is shown; its code is the tested example, escaped.
  expect(html).toContain('role="tablist"');
  expect(html).toContain("createRemoteJWKSet");
  expect(html).not.toContain("<script");
});

test("the code samples are the files the API test suite runs", () => {
  const byValue = Object.fromEntries(samples.map((sample) => [sample.value, sample.code]));
  expect(byValue.node).toBe(example("verify-node.mjs"));
  expect(byValue.python).toBe(example("verify.py"));
  expect(byValue.go).toBe(example("verify.go"));
  expect(byValue.curl).toContain("/api/whoami");
});

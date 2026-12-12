import { expect, test } from "bun:test";
import { pageWidth, pageWidthClass } from "../src/app/page-width";

test("dashboards and audit logs are wide; every other page is a narrow column", () => {
  expect(pageWidth("/admin/audit")).toBe("wide");
  expect(pageWidth("/admin")).toBe("wide");
  expect(pageWidth("/security/passkeys")).toBe("narrow");
  expect(pageWidthClass(pageWidth("/security/passkeys"))).toBe("max-w-3xl");
  expect(pageWidthClass(pageWidth("/admin/audit"))).toBeUndefined();
});

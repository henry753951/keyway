import { expect, test, afterEach } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { applyIconPreset, removeIcon, uploadIcon } from "../src/api/client";
import { LinkIcon } from "../src/components/link-icon";
import {
  catalog,
  moveInGrid,
  presetByName,
  searchCatalog,
} from "../src/features/applications/lib/icon-catalog";
import { drawings } from "../../api/src/features/application-icons/drawings";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
test("all selectable Lucide presets match the same locally licensed geometry on the server", () => {
  expect(catalog.map((item) => item.name)).toEqual(Object.keys(drawings));
  for (const { data: Icon, name } of catalog) {
    const svg = renderToStaticMarkup(<Icon />);
    expect(svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("</svg>"))).toBe(drawings[name]);
  }
  expect(presetByName("constructor")).toBeUndefined();
  expect(searchCatalog(catalog, "round,key").map((item) => item.name)).toEqual(["KeyRoundIcon"]);
  expect(searchCatalog(catalog, "notanicon")).toEqual([]);
});
test("grid navigation clamps at the last available icon", () => {
  expect(moveInGrid("ArrowDown", 4, 10, 6, 2)).toBe(9);
  expect(moveInGrid("PageUp", 2, 48, 6, 4)).toBe(0);
  expect(moveInGrid("Home", 12, 48, 6, 4)).toBe(0);
  expect(moveInGrid("End", 5, 0, 6, 4)).toBeNull();
});
test("transparent link glyphs render from built-ins, unknown ones use the private image endpoint", () => {
  const render = (icon: string, color: string) =>
    renderToStaticMarkup(
      <LinkIcon appId="a/b" link={{ id: "l/x", iconId: "version", iconGlyph: { icon, color } }} />,
    );
  expect(render("HouseIcon", "#AABBCC")).toContain('stroke="#AABBCC"');
  expect(render("HouseIcon", "url(x)")).toContain('stroke="currentColor"');
  const fallback = render("<svg>", "red");
  expect(fallback).toContain("/apps/a%2Fb/links/l%2Fx/icon?v=version");
  expect(fallback).not.toContain("<svg>");
});
test("preset and image writes compare the selected app or link version", async () => {
  const calls: { path: string; version: string | null; body: unknown }[] = [];
  globalThis.fetch = async (path, options) => {
    const headers = new Headers(options?.headers);
    expect(options?.method).toBe("POST");
    calls.push({
      path: String(path),
      version: headers.get("If-Match"),
      body: typeof options?.body === "string" ? JSON.parse(options.body) : options?.body,
    });
    return Response.json({ ok: true, iconId: "saved" });
  };
  const target = { appId: "app", linkId: "link" };
  const tile = { icon: "HouseIcon", color: "#112233" };
  const plain = { icon: "CloudIcon", color: null, glyphColor: "#112233" };
  const file = new File(["test"], "test.png");
  await applyIconPreset({ appId: "app" }, tile, null);
  await applyIconPreset(target, plain, "first");
  await uploadIcon(target, file, "second");
  await removeIcon(target, "third");
  const base = "/api/v1/admin/apps/app";
  expect(calls).toEqual([
    { path: base + "/icon/preset", version: "none", body: tile },
    { path: base + "/links/link/icon/preset", version: "first", body: plain },
    { path: base + "/links/link/icon", version: "second", body: file },
    { path: base + "/links/link/icon/remove", version: "third", body: undefined },
  ]);
});

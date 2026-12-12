import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {
  contrastRatio,
  ICON_SWATCHES,
  iconGlyphColor,
  MIN_ICON_CONTRAST,
  normalizeIconColor,
  toOklch,
} from "../../../packages/icon-colors.ts";
import { PresetError, renderPreset } from "../src/features/application-icons/preset.ts";
import { processIcon } from "../src/features/application-icons/storage.ts";

const rgb = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [
    number,
    number,
    number,
  ];

test("only #RRGGBB colours are accepted, stored uppercase", () => {
  assert.equal(normalizeIconColor("#1d5fd1"), "#1D5FD1");
  for (const bad of ["1D5FD1", "#FFF", "#12345G", "#1234567", "red", "", "#1D5FD1;"])
    assert.equal(normalizeIconColor(bad), null, bad);
  assert.throws(() => iconGlyphColor("#FFF"));
});

test("light backgrounds get a dark shade of their hue, others a light tint", () => {
  const amber = iconGlyphColor("#FFC53D");
  const [ambL, , ambH] = toOklch(rgb(amber));
  assert.ok(Math.abs(ambL - 0.3) < 0.02, `dark glyph at L≈0.3, got ${ambL}`);
  assert.ok(Math.abs(ambH - toOklch(rgb("#FFC53D"))[2]) < 0.15, "same hue");

  const blue = iconGlyphColor("#1D5FD1");
  const [blueL, blueC, blueH] = toOklch(rgb(blue));
  assert.ok(Math.abs(blueL - 0.97) < 0.02, `light tint at L≈0.97, got ${blueL}`);
  assert.ok(blueC > 0.005 && blueC < 0.03, "a tint, not pure white");
  assert.ok(Math.abs(blueH - toOklch(rgb("#1D5FD1"))[2]) < 0.2, "same hue");
  assert.notEqual(blue, "#FFFFFF");
});

test("every swatch keeps its own tinted glyph at 4.5:1 or more", () => {
  for (const swatch of ICON_SWATCHES) {
    const glyph = iconGlyphColor(swatch);
    assert.ok(contrastRatio(swatch, glyph) >= MIN_ICON_CONTRAST, swatch);
    assert.ok(!["#111111", "#000000"].includes(glyph), `${swatch} should not need a fallback`);
  }
});

test("mid-tone colours fall back to near-black or white; no colour drops below 4.5:1", () => {
  // Mid tones where the hue's own shade/tint is not clear enough.
  assert.equal(iconGlyphColor("#E5484D"), "#111111");
  assert.equal(iconGlyphColor("#7F7F00"), "#000000");
  for (let value = 0; value <= 0xffffff; value += 0x010203) {
    const color = `#${value.toString(16).padStart(6, "0").toUpperCase()}`;
    assert.ok(contrastRatio(color, iconGlyphColor(color)) >= MIN_ICON_CONTRAST, color);
  }
});

test("only known Lucide names and solid hex colours reach the preset renderer", async () => {
  for (const name of ["constructor", "__proto__", "NoSuchThingIcon", "../indexIcon", "<svg>"])
    await assert.rejects(
      renderPreset(name, "#1D5FD1"),
      (error: unknown) => error instanceof PresetError && error.code === "unknown_icon",
    );
  await assert.rejects(renderPreset("HouseIcon", "blue"), PresetError);
});

test("a preset renders an opaque full tile with the glyph centred in its derived colour", async () => {
  const { png, color } = await renderPreset("HouseIcon", "#1d5fd1");
  assert.equal(color, "#1D5FD1");
  const meta = await sharp(png).metadata();
  assert.deepEqual([meta.width, meta.height], [512, 512]);
  const stored = await processIcon(png);
  const { data, info } = await sharp(stored)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [128, 128]);
  const at = (x: number, y: number) => data.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4);
  // Fills the tile: opaque in the corner, in the background colour.
  const corner = at(0, 0);
  assert.equal(corner[3], 255);
  assert.ok(Math.abs(corner[0]! - 0x1d) < 8 && Math.abs(corner[2]! - 0xd1) < 8);
  // Some pixels near the centre are the light glyph; nothing at the edge is.
  let light = 0;
  for (let y = 30; y < 98; y++) for (let x = 30; x < 98; x++) if (at(x, y)[0]! > 200) light++;
  assert.ok(light > 100, "the glyph is drawn");
  for (let x = 0; x < 128; x++) assert.ok(at(x, 10)[0]! < 80, "the margin is background");
});

test("a preset without a background is the glyph alone, in its colour or the fallback ink", async () => {
  const plain = await renderPreset("HouseIcon", null);
  assert.equal(plain.color, null);
  assert.equal(plain.glyphColor, null);
  assert.equal(plain.icon, "HouseIcon");
  const { data, info } = await sharp(await processIcon(plain.png))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0, "transparent corner");
  let ink = 0;
  for (let index = 0; index < info.width * info.height; index++) {
    const at = index * 4;
    if (data[at + 3]! > 200) {
      ink++;
      assert.ok(data[at]! < 60, "drawn in the dark fallback ink");
    }
  }
  assert.ok(ink > 100);

  const tinted = await renderPreset("HouseIcon", null, "#c62a36");
  assert.equal(tinted.glyphColor, "#C62A36");
  const { data: tintedPixels } = await sharp(tinted.png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.ok(
    tintedPixels.some((value, i) => i % 4 === 0 && value > 160 && tintedPixels[i + 3] === 255),
  );
  // With a background the glyph colour is derived, never chosen.
  await assert.rejects(renderPreset("HouseIcon", "#1D5FD1", "#FFFFFF"), PresetError);
  await assert.rejects(renderPreset("HouseIcon", null, "white"), PresetError);
});

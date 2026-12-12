// The colours of a preset app icon (圖示庫): the person picks the tile's background; the glyph's
// colour is derived from it, never picked. One module for the API's renderer and the dashboard's
// preview, so both always draw the same pair.

/** The swatch row offered first; any other #RRGGBB is accepted too. */
export const ICON_SWATCHES = [
  "#C62A36",
  "#C2410C",
  "#FFC53D",
  "#1F7A4D",
  "#0F766E",
  "#1D5FD1",
  "#4338CA",
  "#7E3AC2",
  "#BE185D",
  "#1C2024",
] as const;

export const ICON_COLOR_PATTERN = /^#[0-9A-F]{6}$/;

/** `#rrggbb` (either case) as stored: uppercase; null for anything else. */
export function normalizeIconColor(value: string): string | null {
  const upper = value.trim().toUpperCase();
  return ICON_COLOR_PATTERN.test(upper) ? upper : null;
}

/** Background L in OKLCH above which the glyph is a dark shade instead of a light tint. */
const LIGHT_BACKGROUND = 0.7;
const DARK_GLYPH_L = 0.3;
const LIGHT_GLYPH_L = 0.97;
const LIGHT_GLYPH_MAX_C = 0.02;
export const MIN_ICON_CONTRAST = 4.5;
const NEAR_BLACK = "#111111";
const NEAR_WHITE = "#FFFFFF";

type Rgb = [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function parse(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((c) => c / 255) as Rgb;
}

function format(rgb: Rgb): string {
  return `#${rgb
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, c)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/** sRGB (0–1, gamma-encoded) → OKLCH [L, C, h in radians]. */
export function toOklch(rgb: Rgb): [number, number, number] {
  const [r, g, b] = rgb.map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}

/** OKLCH → linear-light sRGB, possibly out of gamut. */
function oklchToLinear(L: number, C: number, h: number): Rgb {
  const A = C * Math.cos(h);
  const B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: Rgb) => rgb.every((c) => c >= -1e-4 && c <= 1 + 1e-4);

/** The colour at L and h with the most chroma up to C that sRGB can show. */
function clampedOklch(L: number, C: number, h: number): string {
  let low = 0;
  let high = C;
  if (!inGamut(oklchToLinear(L, high, h))) {
    for (let step = 0; step < 24; step++) {
      const mid = (low + high) / 2;
      if (inGamut(oklchToLinear(L, mid, h))) low = mid;
      else high = mid;
    }
    high = low;
  }
  return format(oklchToLinear(L, high, h).map(fromLinear) as Rgb);
}

function luminance(hex: string): number {
  const [r, g, b] = parse(hex).map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two #RRGGBB colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The glyph colour for a background. A light background (OKLCH L > 0.7) gets a dark shade of
 * its own hue (L 0.3, its chroma as far as sRGB allows); any other a very light tint of it
 * (L 0.97, little chroma). Below 4.5:1 it falls back to near-black or white, whichever is
 * clearer (pure black where near-black is not enough).
 */
export function iconGlyphColor(background: string): string {
  const color = normalizeIconColor(background);
  if (!color) throw new Error("Not an #RRGGBB colour");
  const [L, C, h] = toOklch(parse(color));
  const glyph =
    L > LIGHT_BACKGROUND
      ? clampedOklch(DARK_GLYPH_L, C, h)
      : clampedOklch(LIGHT_GLYPH_L, Math.min(C, LIGHT_GLYPH_MAX_C), h);
  if (contrastRatio(glyph, color) >= MIN_ICON_CONTRAST) return glyph;
  const fallback =
    contrastRatio(NEAR_BLACK, color) >= contrastRatio(NEAR_WHITE, color) ? NEAR_BLACK : NEAR_WHITE;
  // Mid greys reach 4.5:1 only with pure black (white and black meet at about 4.58:1).
  return contrastRatio(fallback, color) >= MIN_ICON_CONTRAST ? fallback : "#000000";
}

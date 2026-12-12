import sharp from "sharp";
import { iconGlyphColor, normalizeIconColor } from "../../../../../packages/icon-colors.ts";
import { drawings } from "./drawings.ts";

export class PresetError extends Error {
  readonly code: "unknown_icon" | "invalid_color";
  constructor(code: PresetError["code"]) {
    super(code);
    this.code = code;
  }
}

/** Only fixed local geometry and strictly normalized colours reach the SVG renderer. */
export async function renderPreset(
  name: string,
  color: string | null,
  glyph: string | null = null,
) {
  if (!Object.hasOwn(drawings, name)) throw new PresetError("unknown_icon");
  const background = color === null ? null : normalizeIconColor(color);
  const glyphColor = glyph === null ? null : normalizeIconColor(glyph);
  if (
    (color !== null && !background) ||
    (glyph !== null && !glyphColor) ||
    (background && glyphColor)
  )
    throw new PresetError("invalid_color");
  const ink = background ? iconGlyphColor(background) : (glyphColor ?? "#1C2024");
  const tile = background ? `<rect width="24" height="24" fill="${background}"/>` : "";
  const transform = background ? "translate(5.4 5.4) scale(0.55)" : "scale(1)";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 24 24">${tile}<g transform="${transform}" fill="none" color="${ink}" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${drawings[name]}</g></svg>`;
  const image = sharp(Buffer.from(svg));
  const png = await (background ? image.flatten({ background }) : image)
    .png()
    .timeout({ seconds: 5 })
    .toBuffer();
  return { png, icon: name, color: background, glyphColor };
}

import markSource from "../../public/keyway-mark.svg?raw";

/**
 * The Keyway key mark split into its faces, in paint order, so ceremonies (sign-in, NAS) can
 * move each face on its own. Geometry and colours come from public/keyway-mark.svg.
 */
export const markViewBox = /viewBox="([^"]+)"/.exec(markSource)?.[1] ?? "0 0 1 1";
/** The face that lights up once a ceremony completes. */
export const markAccent = "#4c8dff";
const ink = "#16181d";
/** The ink faces on a dark surface use the paper colour. */
const paper = "#f4f5f7";

export type MarkFace = { fill: string; points: string; index: number; rank: number };

const parsed = [...markSource.matchAll(/<polygon fill="([^"]+)"[^>]*points="([^"]+)"/g)].map(
  ([, fill, points], index) => {
    const ys = points!.split(" ").map((pair) => Number(pair.split(",")[1]));
    return { fill: fill!, points: points!, index, bottom: Math.max(...ys) };
  },
);
// Waves run from the lowest faces up.
const ranks = new Map(
  [...parsed].sort((a, b) => b.bottom - a.bottom).map((face, rank) => [face.index, rank]),
);

export function markFaces(tone: "light" | "dark" = "light"): MarkFace[] {
  return parsed.map((face) => ({
    fill: tone === "dark" && face.fill === ink ? paper : face.fill,
    points: face.points,
    index: face.index,
    rank: ranks.get(face.index) ?? 0,
  }));
}

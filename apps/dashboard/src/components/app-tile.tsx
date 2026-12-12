import { useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * A stable hue (0–359) for an app name, so an app without an uploaded icon keeps the same
 * colour everywhere (catalog, directory, sign-in line) and neighbours rarely match.
 */
export function appHue(name: string): number {
  let hash = 2166136261;
  for (const char of name.trim().toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 360;
}

/** The monogram for an app without an icon: its first letter or character, uppercased. */
export function appMonogram(name: string): string {
  const [first = "?"] = Array.from(name.trim());
  return first.toUpperCase();
}

/**
 * An app's icon tile. An uploaded icon keeps its own image; otherwise a monogram on a soft
 * tint of the app's own hue, with a darker letter of the same hue. The corner radius is a
 * share of the size, so a 22px tile on the sign-in line and a 40px catalog tile look alike.
 * Size and letter size come from `className` (e.g. `size-10 text-base`).
 */
export function AppTile({
  name,
  source,
  className,
}: {
  name: string;
  source: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const image = source && failed !== source ? source : null;
  return (
    <span
      aria-hidden
      style={{ "--tile-hue": appHue(name) } as CSSProperties}
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-[24%] leading-none font-semibold select-none",
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-foreground/8 after:ring-inset",
        image
          ? "bg-card"
          : "bg-[oklch(0.91_0.06_var(--tile-hue))] text-[oklch(0.4_0.12_var(--tile-hue))] dark:bg-[oklch(0.34_0.06_var(--tile-hue))] dark:text-[oklch(0.9_0.06_var(--tile-hue))]",
        className,
      )}
    >
      {image ? (
        <img
          src={image}
          alt=""
          width={128}
          height={128}
          className="size-full object-contain"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(image)}
        />
      ) : (
        appMonogram(name)
      )}
    </span>
  );
}

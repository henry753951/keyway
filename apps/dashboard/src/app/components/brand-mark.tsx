import { markFaces, markViewBox } from "@/components/brand-faces";
import { cn } from "@/lib/utils";

const faces = { light: markFaces("light"), dark: markFaces("dark") };

/** The Keyway key mark, drawn inline so it needs no request and follows the tone. */
export function BrandMark({
  className,
  tone = "light",
}: {
  className?: string;
  tone?: "light" | "dark";
}) {
  return (
    <svg
      viewBox={markViewBox}
      aria-hidden="true"
      focusable="false"
      className={cn("block size-8 shrink-0", className)}
    >
      {faces[tone].map((face) => (
        <polygon
          key={face.index}
          points={face.points}
          fill={face.fill}
          stroke={face.fill}
          strokeWidth={0.0207}
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

export function BrandLockup({ className }: { className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <BrandMark className="size-7" />
      <span
        data-brand-text
        className="min-w-0 truncate text-[19px] leading-none font-semibold tracking-tight"
      >
        Keyway
      </span>
    </span>
  );
}

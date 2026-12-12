import { m, useReducedMotion } from "motion/react";
import { markAccent, markFaces, markViewBox } from "@/components/brand-faces";
import { cn } from "@/lib/utils";

/**
 * The Keyway mark assembling itself: faces rise from below in a short wave (lowest first) and
 * the blue face lights once. `replay` changes restart it (e.g. after a new password). With
 * reduced motion it is simply the mark.
 */
export function RisingMark({
  tone = "light",
  className,
  replay = 0,
  delay = 0,
}: {
  tone?: "light" | "dark";
  className?: string;
  replay?: number;
  delay?: number;
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <svg
      key={replay}
      viewBox={markViewBox}
      className={cn("overflow-visible", className)}
      aria-hidden
      focusable="false"
    >
      {markFaces(tone).map((face) => {
        const lit = face.fill === markAccent;
        return (
          <m.polygon
            key={face.index}
            points={face.points}
            fill={face.fill}
            stroke={face.fill}
            strokeWidth={0.0207}
            strokeLinejoin="round"
            initial={reduced ? false : { y: 0.9, opacity: 0 }}
            animate={{ y: 0, opacity: 1, scale: lit && !reduced ? [1, 1.14, 1] : 1 }}
            transition={{
              type: "spring",
              stiffness: 360,
              damping: 26,
              delay: delay + face.rank * 0.028,
              scale: { duration: 0.55, delay: delay + 0.35 + face.rank * 0.012 },
            }}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          />
        );
      })}
    </svg>
  );
}

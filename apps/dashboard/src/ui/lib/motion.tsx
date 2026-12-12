import { LazyMotion } from "motion/react";
import type { ReactNode } from "react";

/**
 * Motion's animation features load after the first paint: components use `m.*`, which renders
 * at once and starts animating when the features arrive (a split chunk). domMax because some
 * pieces glide between places (layoutId). Strict, so a stray `motion.*` (which would pull the
 * whole library back into the main chunk) fails loudly in development.
 */
const loadFeatures = () => import("./motion-features.js").then((module) => module.default);

export function MotionFeatures({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      {children}
    </LazyMotion>
  );
}

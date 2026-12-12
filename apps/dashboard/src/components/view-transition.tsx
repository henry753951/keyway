import { cn } from "@/lib/utils";
import { m, useReducedMotion, type Variants } from "motion/react";
import { useState, type ReactNode } from "react";
import { useNavigationMotion } from "@/lib/navigation/history";

const variants: Variants = {
  enter: (direction: number) =>
    direction === 0 ? { opacity: 0, y: 8 } : { opacity: 0, x: 28 * direction },
  center: { opacity: 1, x: 0, y: 0 },
};
const fixedVariants: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1 },
};

/**
 * Keyway's hierarchy: forward from the right, back from the left, siblings rise.
 *
 * Only the new view animates; the old one is removed at once. Keeping the old view for an exit
 * animation (AnimatePresence) blanked the screen on phones (2026-12-02): tapping again while a
 * view was leaving could leave the leaving view stuck transparent, holding back the new one,
 * and every nested transition inside it with it. A view that only enters can never get stuck.
 */
export function ViewTransition({
  viewKey,
  depth,
  children,
  viewportFixed = false,
  className,
}: {
  viewKey: string;
  depth: number;
  children: ReactNode;
  /** A full-height reader: it fades instead of sliding. */
  viewportFixed?: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const navigation = useNavigationMotion();
  // A traverse the system started (the edge swipe, the browser's buttons) already moved the
  // page: it appears still, where it was. Only the app's own back and forward animate.
  const still = reduced || (navigation.kind === "traverse" && !navigation.animate);
  const [entry, setEntry] = useState({ key: viewKey, depth, direction: 0 });
  if (entry.key !== viewKey) {
    setEntry({ key: viewKey, depth, direction: Math.sign(depth - entry.depth) });
  }
  // No clipping here: pages may bleed into the shell's padding (full-width readers, save
  // bars). The shell's scroll area hides the sideways overflow of the slide instead.
  return (
    <div className="relative min-w-0">
      <m.div
        key={viewKey}
        custom={entry.direction}
        variants={still ? undefined : viewportFixed ? fixedVariants : variants}
        initial={still ? false : "enter"}
        animate="center"
        transition={{ duration: reduced ? 0 : 0.26, ease: [0.22, 1, 0.36, 1] }}
        // Narrow pages (a max-w-* className) sit in the middle of the shell, not against its left.
        className={cn("mx-auto w-full", className)}
        data-view-key={viewKey}
      >
        {children}
      </m.div>
    </div>
  );
}

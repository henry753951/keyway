import { m, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * Lets a card follow its content's height smoothly when `step` changes (one step slides out,
 * the next slides in), and otherwise stays `auto` so messages and fields size themselves.
 * The clip area extends 12px past the content, so focus rings and the slide stay visible.
 */
export function AutoHeight({ step, children }: { step: string; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion() ?? false;
  const [measured, setMeasured] = useState<number | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [shown, setShown] = useState(step);
  if (shown !== step) {
    setShown(step);
    setMoving(step);
  }

  useLayoutEffect(() => {
    const element = inner.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setMeasured(entry.borderBoxSize[0]?.blockSize ?? element.offsetHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!moving) return;
    const timer = window.setTimeout(() => setMoving(null), 420);
    return () => window.clearTimeout(timer);
  }, [moving]);

  const animating = moving !== null && measured !== null && !reduced;
  return (
    <m.div
      initial={false}
      animate={{ height: animating ? measured : "auto" }}
      transition={animating ? { duration: 0.34, ease: [0.16, 1, 0.3, 1] } : { duration: 0 }}
      className="-m-3 overflow-hidden"
    >
      <div ref={inner} className="relative p-3">
        {children}
      </div>
    </m.div>
  );
}

import { m, useReducedMotion } from "motion/react";
import { Check, Clock } from "lucide-react";

/**
 * The mark of a finished step (2026-12-09), iOS style: a soft disc settles in on a spring (a
 * slight overshoot, no bounce back), and the check draws once along its stroke while it
 * settles, about 450 ms in all. `pending`: the disc waits with a slowly turning arc (a change
 * still being applied), and draws the check in place when it turns good. Transform, opacity and
 * stroke only; reduced motion shows the finished mark at once.
 */
export function SuccessMark({ pending = false }: { pending?: boolean }) {
  const reduced = Boolean(useReducedMotion());
  return (
    <m.span
      aria-hidden
      className="relative grid size-20 place-items-center"
      initial={reduced ? false : { scale: 0.82, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 340, damping: 22, mass: 0.7 }}
    >
      <span
        className={
          pending
            ? "absolute inset-0 rounded-full bg-foreground/[0.06] transition-colors duration-500"
            : "absolute inset-0 rounded-full bg-success-soft transition-colors duration-500"
        }
      />
      {pending ? (
        reduced ? (
          <Clock className="relative size-8 text-muted-foreground" strokeWidth={2} />
        ) : (
          <m.svg
            viewBox="0 0 80 80"
            className="absolute inset-0 size-20 text-primary/70"
            fill="none"
            animate={{ rotate: 360 }}
            transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }}
          >
            <circle
              cx="40"
              cy="40"
              r="38"
              stroke="currentColor"
              strokeWidth={3}
              strokeLinecap="round"
              strokeDasharray="60 180"
            />
          </m.svg>
        )
      ) : reduced ? (
        <Check className="relative size-9 text-success" strokeWidth={2.6} />
      ) : (
        <svg viewBox="0 0 24 24" className="relative size-9 text-success" fill="none">
          <m.path
            d="M6 12.4l4 4L18 8.2"
            stroke="currentColor"
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{
              pathLength: { duration: 0.32, delay: 0.12, ease: [0.32, 0.72, 0, 1] },
              opacity: { duration: 0.01, delay: 0.12 },
            }}
          />
        </svg>
      )}
    </m.span>
  );
}

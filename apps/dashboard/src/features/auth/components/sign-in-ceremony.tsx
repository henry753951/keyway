import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect } from "react";
import { markAccent as accent, markFaces, markViewBox as viewBox } from "@/components/brand-faces";

const faces = markFaces();

export type CeremonyPhase = "verifying" | "welcome";

/**
 * The sign-in ceremony: while a credential is checked the mark's faces rise in a quiet wave;
 * once signed in they settle into the mark, the blue face lights, and a greeting names the
 * person before `onDone` continues (about 1.2 s). Reduced motion continues at once.
 */
export function SignInCeremony({
  phase,
  name,
  leaving,
  onDone,
}: {
  phase: CeremonyPhase | null;
  name?: string;
  /** Where the browser goes next, e.g. 「正在前往 Coder…」. */
  leaving: string;
  onDone: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  useEffect(() => {
    if (phase !== "welcome") return;
    const timer = window.setTimeout(onDone, reduced ? 0 : 1250);
    return () => window.clearTimeout(timer);
  }, [phase, reduced, onDone]);

  return (
    <AnimatePresence>
      {phase && !reduced && (
        <m.output
          key="ceremony"
          aria-live="polite"
          className="fixed inset-0 z-50 grid place-items-center bg-background"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.2 } }}
          transition={{ duration: 0.25 }}
        >
          <div className="flex flex-col items-center gap-6 text-center">
            <svg viewBox={viewBox} className="size-24 overflow-visible" aria-hidden>
              {faces.map((face) => {
                const rank = face.rank;
                const lit = phase === "welcome" && face.fill === accent;
                return (
                  <m.polygon
                    key={face.index}
                    points={face.points}
                    fill={face.fill}
                    stroke={face.fill}
                    strokeWidth={0.0207}
                    strokeLinejoin="round"
                    initial={{ y: 0.9, opacity: 0 }}
                    animate={
                      phase === "verifying"
                        ? { y: [0.35, 0, 0.35], opacity: [0.35, 1, 0.35] }
                        : { y: 0, opacity: 1, scale: lit ? [1, 1.12, 1] : 1 }
                    }
                    transition={
                      phase === "verifying"
                        ? {
                            duration: 1.4,
                            repeat: Infinity,
                            ease: "easeInOut",
                            delay: rank * 0.045,
                          }
                        : {
                            type: "spring",
                            stiffness: 380,
                            damping: 26,
                            delay: rank * 0.02,
                            scale: { duration: 0.5, delay: 0.25 + rank * 0.01 },
                          }
                    }
                    style={{ transformBox: "fill-box", transformOrigin: "center" }}
                  />
                );
              })}
            </svg>
            <AnimatePresence mode="wait" initial={false}>
              <m.div
                key={phase}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25, delay: phase === "welcome" ? 0.2 : 0 }}
              >
                {phase === "verifying" ? (
                  <p className="text-sm text-muted-foreground">正在驗證…</p>
                ) : (
                  <>
                    <p className="text-[22px] font-semibold tracking-tight">
                      歡迎回來{name ? `，${name}` : ""}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">{leaving}</p>
                  </>
                )}
              </m.div>
            </AnimatePresence>
          </div>
        </m.output>
      )}
    </AnimatePresence>
  );
}

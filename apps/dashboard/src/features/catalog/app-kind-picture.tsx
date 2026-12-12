import { Globe, Link2, ShieldCheck, type LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

/** The small badge that says what the kind stands in front of: a link, a sign-in, a service. */
const badge: Record<NewKind, LucideIcon> = {
  bookmark: Link2,
  sso: ShieldCheck,
  route: Globe,
};

/*
 * One calm picture per kind: the kind's mark on its tile, with a badge for what it stands in front
 * of. It enters once; reduced motion shows it at once.
 */
export function AppKindPicture({ kind }: { kind: NewKind }) {
  const reduced = useReducedMotion();
  const Mark = kindMeta[kind].icon;
  const Badge = badge[kind];
  return (
    <m.span
      aria-hidden
      initial={reduced ? false : { opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        "relative grid size-14 shrink-0 place-items-center rounded-2xl [&_svg]:size-6",
        kindMeta[kind].tile,
      )}
    >
      <Mark />
      <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full bg-card text-muted-foreground shadow-sm [&_svg]:size-3">
        <Badge />
      </span>
    </m.span>
  );
}

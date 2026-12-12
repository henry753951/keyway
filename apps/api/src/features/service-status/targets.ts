import { z } from "zod";

/** The scraper assigns one stable id per service. The job never comes from a request. */
export const PROBE_JOB = "keyway-probes";
export const probeId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/);

/**
 * Supplied by the operator, independently of observed metric labels. Omit memberName
 * for a private target. Never infer a public label from a URL, hostname or target id.
 */
const memberName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{M}\p{N} ()（）&+-]+$/u);
export const probeTargets = z
  .array(
    z.strictObject({
      id: probeId,
      name: z.string().trim().min(1).max(120),
      memberName: memberName.optional(),
    }),
  )
  .max(200)
  .refine((targets) => {
    const names = targets.flatMap((t) => (t.memberName ? [t.memberName.toLowerCase()] : []));
    return (
      new Set(names).size === names.length &&
      new Set(targets.map((t) => t.id)).size === targets.length
    );
  }, "Duplicate probe id or public service name");
export type ProbeTarget = z.infer<typeof probeTargets>[number];

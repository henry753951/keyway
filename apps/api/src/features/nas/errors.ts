/**
 * A NAS failure. The message is a stable code such as `nas_unavailable`: never upstream text,
 * passwords, SIDs or request bodies.
 */
export class NasError extends Error {}

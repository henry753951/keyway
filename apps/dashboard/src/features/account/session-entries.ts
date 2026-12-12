import type { AccountSession } from "@/api/contract";

/**
 * One row of 登入裝置: a sign-in, or several sign-ins of the same browser and system from the same
 * address (a browser signed in again after its cookies were cleared), which read as one device.
 * Ending the row ends each of its sign-ins.
 */
export type DeviceEntry = {
  key: string;
  device: string;
  current: boolean;
  /** Newest first. */
  sessions: AccountSession[];
};

/**
 * The live sign-ins as device rows, newest first. The current sign-in is always a row of its own,
 * never folded with an older sign-in of the same browser.
 */
export function deviceEntries(sessions: readonly AccountSession[], now: number): DeviceEntry[] {
  const entries = new Map<string, DeviceEntry>();
  const live = sessions
    .filter((session) => Date.parse(session.expiresAt) > now)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  for (const session of live) {
    const key = session.current
      ? `current:${session.id}`
      : `browser:${session.device}\n${session.ipAddress ?? ""}`;
    const entry = entries.get(key);
    if (entry) entry.sessions.push(session);
    else
      entries.set(key, {
        key,
        device: session.device,
        current: session.current,
        sessions: [session],
      });
  }
  return [...entries.values()];
}

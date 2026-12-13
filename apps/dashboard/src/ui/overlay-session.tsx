import { Fragment, memo, useState, type ReactNode } from "react";

export type OverlayControl = { open: boolean; onAfterClose: () => void };

/**
 * A sheet with a fresh draft on each opening. Keep the last selection until Radix
 * finishes closing, including when reduced motion skips the animation. An interrupted
 * close can only release its own draft, never the next one.
 */
export function OverlaySession<T>({
  value,
  children,
}: {
  value: T | null;
  children: (value: T, control: OverlayControl) => ReactNode;
}) {
  const [session, setSession] = useState({ value, open: value !== null, id: 0 });
  const open = value !== null;
  if (open !== session.open || (open && value !== session.value)) {
    setSession({
      value: value ?? session.value,
      open,
      id: session.id + Number(open && !session.open),
    });
  }
  if (session.value === null) return null;
  const onAfterClose = () =>
    setSession((current) =>
      current.id === session.id && !current.open ? { ...current, value: null } : current,
    );
  return <Fragment key={session.id}>{children(session.value, { open, onAfterClose })}</Fragment>;
}

// Route changes can clear a form immediately. Keep its last committed content
// until Radix unmounts the surface, including when a close is interrupted.
export const OverlayContent = memo(
  function OverlayContent({ children }: { open: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (_, next) => !next.open,
);

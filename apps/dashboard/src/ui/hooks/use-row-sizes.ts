import type { VirtualItem } from "@tanstack/react-virtual";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { VirtualListHandle } from "../virtual-list.js";
import { currentEntryKey } from "../navigation/history.js";

/** In memory only: a reload measures the rows again. */
const saved = new Map<string, VirtualItem[]>();

/**
 * A long list's measured row sizes, kept per history entry: when Back returns to the entry, the
 * list is as tall as it was at once, so the navigation module (lib/navigation) can put the
 * scroll position back on the same rows. The position itself is the module's.
 */
export function useRowSizes(name: string) {
  const [key] = useState(() => `${name}@${currentEntryKey()}`);
  const [initialSizes] = useState(() => saved.get(key));
  const handle = useRef<VirtualListHandle>(null);

  // Layout cleanups run before the list's own, while it can still report its row sizes.
  const save = useEffectEvent(() => {
    saved.delete(key);
    saved.set(key, handle.current?.sizes() ?? []);
    while (saved.size > 20) saved.delete(saved.keys().next().value!);
  });
  useLayoutEffect(() => () => save(), []);

  return { handle, initialSizes };
}

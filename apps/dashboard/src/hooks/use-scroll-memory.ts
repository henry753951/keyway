import type { VirtualItem } from "@tanstack/react-virtual";
import { useLayoutEffect, useRef, useState } from "react";
import type { VirtualListHandle } from "@/components/virtual-list";
import { currentEntryKey } from "@/lib/navigation/history";

/**
 * A virtual list's row sizes per history entry. The scroll position itself belongs to the
 * navigation module (`lib/navigation/scroll-memory`): it restores the shell's scroll area when
 * Back returns to the entry. Measured row sizes let the list draw its real height before any
 * row is measured, so the restored position lands where it was.
 */
const saved = new Map<string, VirtualItem[]>();
const MAX_LISTS = 20;

/**
 * `handle` goes on the list; `initialSizes` seeds it when this entry was left with the list
 * showing. `name` tells apart several lists on one page (usually one per filter set).
 */
export function useScrollMemory(name: string) {
  // The entry the list was shown in: a fresh navigation has none and starts at the top.
  const [key] = useState(() => `${name}@${currentEntryKey()}`);
  const [initialSizes] = useState(() => saved.get(key));
  const handle = useRef<VirtualListHandle>(null);

  // Layout cleanups run before the list's own, while it can still report its row sizes.
  useLayoutEffect(
    () => () => {
      const sizes = handle.current?.sizes() ?? [];
      saved.delete(key);
      saved.set(key, sizes);
      while (saved.size > MAX_LISTS) saved.delete(saved.keys().next().value!);
    },
    [key],
  );

  return { handle, initialSizes };
}

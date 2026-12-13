import { useSyncExternalStore } from "react";
import { isTourId, tourById, tours, type TourId } from "./catalog";
import { advance, begin, type TourDef, type TourEvent, type TourState } from "./model";

/*
 * The one running tour, shared by the host that draws it, `startTour` callers (documentation,
 * empty states, 開始使用) and the shell (which holds other prompts while a tour runs).
 */

type Context = { roles: readonly string[]; navigate: (href: string) => void };
type Running = { def: TourDef<TourId>; state: TourState } | null;

let context: Context | null = null;
let running: Running = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/**
 * The shell: who is signed in and how to open a page. Null on sign-out ends any tour, unless the
 * shell sets it again at once (an effect re-run, which must not end a tour it just started).
 */
export function setTourContext(next: Context | null) {
  context = next;
  if (next && running && !tourAvailable(running.def.id)) running = null;
  if (!next)
    queueMicrotask(() => {
      if (context || !running) return;
      running = null;
      emit();
    });
  emit();
}

export function tourAvailable(id: string): boolean {
  if (!context || !isTourId(id)) return false;
  const def = tourById(id);
  return Boolean(def && (def.available?.({ roles: context.roles }) ?? true));
}

/**
 * Starts tour `id`: opens its first page (unless already on it) and spotlights its first step.
 * Another running tour ends. False, doing nothing, when the tour is not available here.
 */
export function startTour(id: string): boolean {
  if (!tourAvailable(id) || !context) return false;
  const def = tourById(id)!;
  if (window.location.pathname !== def.start) context.navigate(def.start);
  running = { def, state: begin(def) };
  emit();
  return true;
}

/** Feeds an event to the running tour. */
export function tourEvent(event: TourEvent) {
  if (!running) return;
  const state = advance(running.def, running.state, event);
  if (state === running.state) return;
  running = { ...running, state };
  emit();
}

export const tourSucceeded = (id: TourId) => tourEvent({ type: "success", id });
export const endTour = () => tourEvent({ type: "end" });
export function cancelTour(id: TourId) {
  if (running?.def.id === id) endTour();
}

/** Clears a tour that has finished showing its ending. */
export function clearTour() {
  if (!running || running.state.status === "active") return;
  running = null;
  emit();
}

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};

export const useRunningTour = (): Running =>
  useSyncExternalStore(
    subscribe,
    () => running,
    () => null,
  );

/** Whether a tour is on screen: other prompts wait. */
export const useTourActive = () =>
  useSyncExternalStore(
    subscribe,
    () => running !== null,
    () => false,
  );

export const useTourAvailable = (id: string) =>
  useSyncExternalStore(
    subscribe,
    () => tourAvailable(id),
    () => false,
  );

/** Recompute the visible tour list when the signed-in person's roles change. */
export function useOfferedTours() {
  const current = useSyncExternalStore(
    subscribe,
    () => context,
    () => null,
  );
  return current ? tours.filter((tour) => tour.available?.({ roles: current.roles }) ?? true) : [];
}

/** For tests. */
export function resetTours() {
  context = null;
  running = null;
}

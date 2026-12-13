/*
 * Task tours: a short walkthrough of one real task (新增一個應用,
 * 發佈公告), not of the product. Each step spotlights a control and waits for the person to
 * use it; the tour moves on when the task has moved on. This file is the pure part: the step
 * model and how events advance it. No DOM access here.
 */

/** What finishes a step. */
export type Until =
  /** Confirmed by the save handler, never inferred from a closed form. */
  | { kind: "success" }
  /** The person used the step's own control. */
  | { kind: "click" }
  /** The address reached a page (a string is a path prefix). */
  | { kind: "path"; match: RegExp | string }
  /** Another control appeared (a sheet opened, a saved row showed up). */
  | { kind: "visible"; anchor: string }
  /** The step's control went away (its dialog closed, its form was sent). */
  | { kind: "gone" }
  /** Only an explanation: a 「下一步」 button. */
  | { kind: "next" };

export type TourStep = {
  /** A `data-tour` name (`[data-tour~="name"]`); a list means the first one on screen. */
  anchor: string | readonly string[];
  /** 2–8 characters: what to do here. */
  title: string;
  /** At most one line. */
  body?: string;
  until: Until;
  /** Skipped when its control never appears (an option some people do not have). */
  optional?: boolean;
  /**
   * The person fills in a page and the control is where it ends (a form's 建立): the page stays
   * undimmed and focus stays where the person is, not on the control.
   */
  form?: boolean;
};

export type TourWho = { roles: readonly string[] };

export type TourDef<Id extends string = string> = {
  id: Id;
  /** The task, as a short verb phrase (新增一個應用). */
  title: string;
  /** One line under it in pickers. */
  summary: string;
  /** Where the tour begins; starting it opens this page first. */
  start: string;
  /** Who can do this task here (roles, features). */
  available?: (who: TourWho) => boolean;
  steps: readonly TourStep[];
};

export type TourStatus = "active" | "done" | "ended" | "lost";
export type TourState = { id: string; index: number; status: TourStatus };

export type TourEvent =
  | { type: "success"; id: string }
  | { type: "click"; anchor: string }
  | { type: "path"; pathname: string }
  | { type: "visible"; anchor: string }
  | { type: "gone"; anchor: string }
  | { type: "next" }
  /** 完成 on a 下一步 step when every step after it is optional and not on screen. */
  | { type: "finish" }
  /** A later step's control is on screen while this step's is gone: the page moved ahead. */
  | { type: "show"; anchor: string }
  | { type: "end" }
  /** The current step's control did not appear in time. */
  | { type: "timeout" };

export const anchorsOf = (step: TourStep): readonly string[] =>
  typeof step.anchor === "string" ? [step.anchor] : step.anchor;

export const begin = (def: TourDef): TourState => ({ id: def.id, index: 0, status: "active" });

export function pathMatches(match: RegExp | string, pathname: string) {
  return typeof match === "string"
    ? pathname === match || pathname.startsWith(match.endsWith("/") ? match : `${match}/`)
    : match.test(pathname);
}

/** Whether `event` finishes `step`. */
export function finishes(step: TourStep, event: TourEvent): boolean {
  const until = step.until;
  switch (event.type) {
    case "click":
      return until.kind === "click" && anchorsOf(step).includes(event.anchor);
    case "path":
      return until.kind === "path" && pathMatches(until.match, event.pathname);
    case "visible":
      return until.kind === "visible" && until.anchor === event.anchor;
    case "gone":
      return until.kind === "gone" && anchorsOf(step).includes(event.anchor);
    case "next":
      return until.kind === "next";
    default:
      return false;
  }
}

function forward(def: TourDef, state: TourState): TourState {
  const index = state.index + 1;
  return index >= def.steps.length
    ? { ...state, index: def.steps.length - 1, status: "done" }
    : { ...state, index };
}

/**
 * The next state. A step finishes on its own event; a later step's event also counts (the person
 * went ahead faster than the tour), so the tour jumps there. Ending is always allowed; a
 * required control that never shows up ends the tour as `lost`.
 */
export function advance(def: TourDef, state: TourState, event: TourEvent): TourState {
  if (state.status !== "active" || state.id !== def.id) return state;
  if (event.type === "end") return { ...state, status: "ended" };
  const step = def.steps[state.index];
  if (!step) return { ...state, status: "ended" };
  if (event.type === "success")
    return event.id === def.id && step.until.kind === "success" ? forward(def, state) : state;
  // Save flows may open a sheet over the last page. Repeated path events there must not rewind the sheet.
  if (event.type === "path" && def.steps.at(-1)?.until.kind === "success") {
    const index =
      event.pathname === def.start ? 0 : def.steps.findIndex((item) => finishes(item, event)) + 1;
    if (index === 0 && (state.index > 0 || event.pathname !== def.start))
      return { ...state, status: "ended" };
    if (
      index < state.index &&
      def.steps.slice(index, state.index).every((item) => item.until.kind === "visible")
    )
      return state;
    return index === state.index ? state : { ...state, index };
  }
  if (event.type === "timeout")
    return step.optional ? forward(def, state) : { ...state, status: "lost" };
  if (finishes(step, event)) return forward(def, state);
  if (event.type === "finish")
    return step.until.kind === "next" && onlyOptionalAfter(def, state.index)
      ? { ...state, index: def.steps.length - 1, status: "done" }
      : state;
  if (event.type === "show") {
    const at = def.steps.findIndex(
      (later, index) => index > state.index && anchorsOf(later).includes(event.anchor),
    );
    return at === -1 ? state : { ...state, index: at };
  }
  // Ahead of the tour: a later step's own event (never a 下一步 explanation's).
  for (let index = state.index + 1; index < def.steps.length; index += 1) {
    const later = def.steps[index]!;
    if (later.until.kind !== "next" && finishes(later, event))
      return forward(def, { ...state, index });
  }
  return state;
}

/** Whether every step after `index` may be skipped (there is at least one). */
export const onlyOptionalAfter = (def: TourDef, index: number) =>
  index < def.steps.length - 1 && def.steps.slice(index + 1).every((step) => step.optional);

/** 「新增一個應用 · 第 2 步，共 4 步」 */
export const stepLabel = (def: TourDef, state: TourState) =>
  `${def.title} · 第 ${state.index + 1} 步，共 ${def.steps.length} 步`;

/** Problems with a set of tours (for tests): sizes, ids, anchors, copy length. */
export function validateTours(defs: readonly TourDef[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const def of defs) {
    if (seen.has(def.id)) problems.push(`${def.id}: duplicate id`);
    seen.add(def.id);
    if (def.steps.length < 2 || def.steps.length > 6)
      problems.push(`${def.id}: ${def.steps.length} steps (2–6)`);
    if (!def.start.startsWith("/")) problems.push(`${def.id}: start is not a path`);
    def.steps.forEach((step, index) => {
      const where = `${def.id}#${index + 1}`;
      if (
        anchorsOf(step).length === 0 ||
        anchorsOf(step).some((name) => !/^[a-z0-9-]+$/.test(name))
      )
        problems.push(`${where}: anchor`);
      if (step.title.length < 2 || step.title.length > 12) problems.push(`${where}: title length`);
      if (step.body && step.body.length > 40) problems.push(`${where}: body longer than a line`);
      if (step.until.kind === "visible" && !/^[a-z0-9-]+$/.test(step.until.anchor))
        problems.push(`${where}: until anchor`);
    });
  }
  return problems;
}

/** `?tour=<id>` on any page starts that tour; the parameter is removed once read. */
export function tourFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get("tour");
  return id && /^[a-z0-9.-]{1,40}$/.test(id) ? id : null;
}

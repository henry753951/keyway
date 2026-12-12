/**
 * Elements that live outside an open panel but must not close it when used: a guided tour's
 * note (`data-tour-note`), or anything an app marks `data-keep-overlay`.
 */
export const fromTourNote = (target: EventTarget | null) =>
  target instanceof Element && target.closest("[data-tour-note], [data-keep-overlay]") !== null;

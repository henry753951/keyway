/**
 * The signed-in shell scrolls its content area, not the document: the top bar and the phone tab
 * bar stay put, and a page only scrolls when it does not fit between them.
 */
export const SCROLL_ROOT_ID = "app-scroll";

const scrollRoot = () => document.getElementById(SCROLL_ROOT_ID);

/** Scrolls the content area (or the document outside the shell, e.g. on the login page). */
export function scrollContentTo(top: number) {
  (scrollRoot() ?? window).scrollTo({ top, behavior: "instant" });
}

export const contentScrollTop = () => scrollRoot()?.scrollTop ?? window.scrollY;

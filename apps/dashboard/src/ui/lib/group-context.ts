import { createContext, useContext } from "react";

/** Inside a Section's group (its `ul`): rows render as `li`. */
export const InSection = createContext(false);

/**
 * Rows fade in: set by `PageState` inside a group, where it cannot wrap the rows in an element
 * of its own (a `ul` holds only `li`s). Each row puts the fade on its own `li`.
 */
export const RowFade = createContext(false);

/** The fade class for a row's `li`, when its group's `PageState` asks for one. */
export const useRowFade = () => (useContext(RowFade) ? "hsl-fade" : undefined);

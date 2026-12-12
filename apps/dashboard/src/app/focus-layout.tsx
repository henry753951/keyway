import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/*
 * The shell's "focus" layout (user decision, 2026-11-30): a page that is a confirmation or binding
 * step (a ceremony) asks the shell to drop its top bar, sidebar and phone tab bar while it is
 * shown, so the step fills the screen. Pages opt in with `useFocusLayout()`; the shell reads the
 * flag from `useFocusLayoutState()`. A counter, so nested or overlapping requests do not race.
 */

type FocusApi = { enter: () => void; leave: () => void };

const FocusContext = createContext<FocusApi>({ enter: () => undefined, leave: () => undefined });

/** For the shell: whether any page currently asks for the focus layout, and its provider. */
export function useFocusLayoutState(): [boolean, (children: ReactNode) => ReactNode] {
  const [count, setCount] = useState(0);
  const api = useMemo<FocusApi>(
    () => ({
      enter: () => setCount((value) => value + 1),
      leave: () => setCount((value) => Math.max(0, value - 1)),
    }),
    [],
  );
  return [
    count > 0,
    (children) => <FocusContext.Provider value={api}>{children}</FocusContext.Provider>,
  ];
}

/** For a page: show it without the shell's navigation while `active`. */
export function useFocusLayout(active = true) {
  const { enter, leave } = useContext(FocusContext);
  // Layout effect: the chrome is gone before the first paint of the step.
  useLayoutEffect(() => {
    if (!active) return;
    enter();
    return leave;
  }, [active, enter, leave]);
}

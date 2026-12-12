import { expect, test } from "bun:test";
import { chrome, runFixture, source } from "./browser-fixture";

/*
 * Regression (2026-12-02, reported from an iPhone): tapping quickly between pages sometimes left
 * a blank screen: a view tapped away from while it was still animating could stay transparent
 * and hold back the next one (AnimatePresence, mode "wait").
 * Views now only enter; this drives rapid taps through nested transitions and checks that the
 * current view, and only it, ends visible and in place.
 */
test.skipIf(!chrome)(
  "rapid taps always end on the current view, visible and in place",
  async () => {
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { LazyMotion, domMax } from "motion/react";
import { ViewTransition } from ${source("components/view-transition.tsx")};
const control = {};
// As in the app: a page-level transition, and a section's own transition inside one page.
function Host() {
  const [view, setView] = useState({ key: "a", depth: 0 });
  control.set = setView;
  return (
    <LazyMotion features={domMax}>
      <ViewTransition viewKey={view.key === "c" ? "other" : "section"} depth={0}>
        {view.key === "c" ? (
          <p>other</p>
        ) : (
          <ViewTransition viewKey={"inner-" + view.key} depth={view.depth}>
            <p style={{ height: 400 }}>{view.key}</p>
          </ViewTransition>
        )}
      </ViewTransition>
    </LazyMotion>
  );
}
createRoot(document.getElementById("root")).render(<Host />);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const keys = [["a", 0], ["b", 1], ["c", 0]];
try {
  await pause(400);
  for (let round = 0; round < 24; round++) {
    // Taps 10–130 ms apart: each lands before the previous transition has finished.
    let last;
    for (let tap = 0; tap < 6; tap++) {
      last = keys[Math.floor(Math.random() * keys.length)];
      control.set({ key: last[0], depth: last[1] });
      await pause(10 + Math.random() * 120);
    }
    await pause(700);
    const outer = [...document.querySelectorAll("#root > div > [data-view-key]")];
    const expected = last[0] === "c" ? "other" : "section";
    if (outer.length !== 1 || outer[0].dataset.viewKey !== expected)
      throw new Error("round " + round + ": showing " + outer.map((view) => view.dataset.viewKey).join(",") + ", expected " + expected);
    for (const view of document.querySelectorAll("[data-view-key]")) {
      const style = getComputedStyle(view);
      if (style.opacity !== "1" || style.transform !== "none")
        throw new Error("round " + round + ": " + view.dataset.viewKey + " stuck at opacity " + style.opacity + ", " + style.transform);
    }
  }
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      ["375,812"],
    );
    expect(results).toEqual(["PASS"]);
  },
  60000,
);

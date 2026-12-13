import { expect, test } from "bun:test";
import { chrome, runFixture, source } from "./browser-fixture";

test.skipIf(!chrome)(
  "conditional editors keep their draft through exit, discard it at rest and isolate rapid reopen",
  async () => {
    const sizes = ["375,812", "820,1024", "1180,820", "1440,900"];
    const result = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { useState, StrictMode } from "react";
import { LazyMotion, domMax } from "motion/react";
import { OverlaySession } from ${source("ui/overlay-session.tsx")};
import { EditSheet } from ${source("ui/edit-sheet.tsx")};
import { DeletionReview } from ${source("ui/deletion-review.tsx")};
// The browser fixture doesn't bundle Tailwind. Exercise Radix's real animation lifecycle.
const css = document.createElement("style");
css.textContent = "@keyframes leave { to { opacity: 0 } } [data-state=closed] { animation: leave 180ms forwards }";
document.head.append(css);
function Host() {
  const [selection, setSelection] = useState(null);
  return <>
    {["one", "two", "delete"].map(v => <button key={v} id={v} onClick={() => setSelection(v)}>{v}</button>)}
    <OverlaySession value={selection}>{(name, control) => <>
      <output id="held">{name}</output>
      {name === "delete"
        ? <DeletionReview {...control} title="刪除" removed={["選取項目"]} kept={[]} hold={false}
            confirmLabel="刪除" onDelete={async () => false} onOpenChange={() => setSelection(null)} />
        : <EditSheet {...control} title={name} onOpenChange={() => setSelection(null)}>
            <input id="draft" defaultValue={name} /><button type="button" id="close" onClick={() => setSelection(null)}>關閉</button>
          </EditSheet>}
    </>}</OverlaySession>
  </>;
}
createRoot(document.getElementById("root")).render(<StrictMode><LazyMotion features={domMax}><Host /></LazyMotion></StrictMode>);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const find = selector => document.querySelector(selector);
const expect = (condition, message) => { if (!condition) throw new Error(message); };
(async () => {
  await delay(100);
  find("#one").click();
  await delay(80);
  find("#draft").value = "unsaved";
  find("#close").click();
  await delay(30);
  expect(find('[data-slot="sheet-content"][data-state="closed"] #draft')?.value === "unsaved", "lost closing draft");
  find("#two").click();
  await delay(350);
  expect(find("#draft")?.value === "two", "old cleanup removed or contaminated new draft");
  find("#close").click();
  await delay(350);
  expect(!find("#held") && !find("#draft"), "closed selection still held");
  find("#delete").click();
  await delay(80);
  document.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true}));
  await delay(30);
  expect(find('[role="alertdialog"][data-state="closed"]'), "confirmation skipped exit");
  await delay(350);
  expect(!find("#held"), "confirmation still held");
  css.textContent = "";
  find("#one").click();
  await delay(80);
  find("#close").click();
  await delay(80);
  expect(!find("#held"), "motion-free close did not clear");
  document.body.dataset.result = "PASS";
})().catch(error => document.body.dataset.result = error.message);
`,
      sizes,
    );
    expect(result).toEqual(sizes.map(() => "PASS"));
  },
  60_000,
);

// Run after Vite. A component test without the CSS shipped to browsers missed square groups.
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chrome, runFixture, source } from "./browser-fixture";

const dist = join(import.meta.dirname, "../dist");
const index = await readFile(join(dist, "index.html"), "utf8");
const paths = [...index.matchAll(/href="(\/assets\/[^"]+\.css)"/g)].map((m) => m[1]);
const css = (await Promise.all(paths.map((path) => readFile(join(dist, path), "utf8")))).join("\n");
for (const rule of [
  ".group-surface",
  ".dialog-surface",
  ".sheet-center",
  "@keyframes sheet-out",
  "@keyframes dialog-out",
])
  assert(css.includes(rule), "Missing dashboard rule " + rule);
if (chrome) {
  const results = await runFixture(
    `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Section, Row, NavigationRow, sectionSurface } from ${source("ui/list.tsx")};
import { InsetGroup, Row as LegacyRow } from ${source("components/inset-group.tsx")};
import { Sheet as LegacySheet } from ${source("components/ui/sheet.tsx")};
import { Sheet } from ${source("ui/sheet.tsx")};
import { FlowDialog } from ${source("ui/flow-dialog.tsx")};
import { MotionFeatures } from ${source("ui/lib/motion.tsx")};
import { QueryClient, QueryClientProvider } from ${JSON.stringify(Bun.resolveSync("@tanstack/react-query", import.meta.dirname))};
import { AnnouncementsPage } from ${source("features/announcements/announcements-page.tsx")};
import { TooltipProvider } from ${source("ui/tooltip.tsx")};
const style=document.createElement("style");
style.textContent=${JSON.stringify(css)};
document.head.append(style);
const root=createRoot(document.getElementById("root"));
function render(open){
 flushSync(()=>root.render(<MotionFeatures>
   <Section caption="Status"><NavigationRow title="Storage" href="/storage" /></Section>
   <InsetGroup label="Accounts"><LegacyRow label="User" /></InsetGroup>
   <ul className={sectionSurface}><li>Virtual</li></ul>
   <FlowDialog open={open} onClose={()=>{}} title="Add" description="Choose" stepKey={open?"pick":"closed"}>{open && <p>Choose an option</p>}</FlowDialog>
 </MotionFeatures>))
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try {
 if (Row!==LegacyRow || Sheet!==LegacySheet) throw Error("Separate UI implementations");
 render(true);
 await wait(430);
 const groups=[...document.querySelectorAll("#root ul")];
 if(groups.length!==3)throw Error("Missing group");
 for(const group of groups){
 const s=getComputedStyle(group);
 if(![s.borderTopLeftRadius,s.borderTopRightRadius,s.borderBottomLeftRadius,s.borderBottomRightRadius].every(r=>parseFloat(r)>=18)||!["hidden","clip"].includes(s.overflow)||s.backgroundColor==="rgba(0, 0, 0, 0)")throw Error("Unstyled list "+group.className);
 }
 const dialog=()=>document.querySelector(".dialog-surface");
 if(!dialog())throw Error("Missing dialog");
 render(false);
 if(!dialog()?.textContent.includes("Choose an option") || !getComputedStyle(dialog()).animationName.includes("out"))throw Error("Dialog vanished before exit");
 await wait(370);
 if(dialog())throw Error("Orphaned dialog");
 // The shared Pane owns the title separator and search inset. A page toolbar here
 // would add a sticky backdrop, a second hairline and extra space below search.
 window.fetch=async()=>Response.json({items:[],unread:0});
 flushSync(()=>root.render(<MotionFeatures><QueryClientProvider client={new QueryClient()}>
   <TooltipProvider><AnnouncementsPage me={{roles:["member"]}} navigate={()=>{}} /></TooltipProvider>
 </QueryClientProvider></MotionFeatures>));
 const toolbar=document.querySelector("[data-list-toolbar]");
 if(!toolbar) throw Error("Missing announcement toolbar");
 if(innerWidth>=1024){
   const pane=document.querySelector('section[aria-label="公告"]');
   const [title,search]=pane.children;
   if(title.offsetHeight!==search.offsetHeight || toolbar.parentElement!==search || getComputedStyle(toolbar).position==="sticky")
     throw Error("Nested or oversized pane bars");
   if(getComputedStyle(search).borderBottomWidth!=="0px" || title.querySelector(".border-b"))
     throw Error("Extra pane divider");
 } else if(getComputedStyle(toolbar).position!=="sticky") throw Error("Missing mobile sticky search");
 document.body.dataset.result="PASS";
} catch(e){document.body.dataset.result=String(e)}
`,
    ["375,812", "820,1024", "1180,820", "1440,900"],
  );
  assert.deepEqual(results, Array(4).fill("PASS"));
}

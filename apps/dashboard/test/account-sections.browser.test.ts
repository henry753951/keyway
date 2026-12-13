import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, runFixture, source } from "./browser-fixture";

test.skipIf(!chrome)(
  "settings drill into the current pane on wide screens and push a full page on phones",
  async () => {
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { QueryClient, QueryClientProvider } from ${JSON.stringify(Bun.resolveSync("@tanstack/react-query", import.meta.dirname))};
import { AccountSection } from ${source("features/account/account-section.tsx")};
import { SecuritySection } from ${source("features/account/security-section.tsx")};
import { ReauthProvider } from ${source("features/account/reauth/reauth-context.tsx")};
import { MotionFeatures } from ${source("ui/lib/motion.tsx")};
import { TooltipProvider } from ${source("ui/tooltip.tsx")};
import { installNavigation, pushUrl, appBack } from ${source("ui/navigation/history.ts")};

const root=createRoot(document.getElementById("root"));
const query=new QueryClient({defaultOptions:{queries:{retry:false}}});
const me={id:"abc",displayName:"Sample",username:"sample",email:"sample@example.test",roles:["member"],status:"ACTIVE"};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(ready,reason){
 for(let i=0;i<100;i++){
   if(ready())return;
   await pause(20);
 }
 throw Error(reason);
}
const stage=()=>document.querySelector("#root [data-view-key]");
const nav=()=>document.querySelector('nav[data-tour="section-pages"]');
const settings={categories:[],quietHours:null,push:{publicKey:null},devices:[]};
const sessions=["Tablet","Laptop"].map(device=>({
 id:crypto.randomUUID(),authMethod:"PASSKEY",approvedBy:null,acceptsSignInRequests:null,device,
 ipAddress:null,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),current:false,
}));
window.fetch=async url=>{
 const path=new URL(String(url),location.href).pathname;
 if(path.endsWith("/notification-preferences"))return Response.json(settings);
 if(path.endsWith("/notification-log"))return Response.json({items:[],nextCursor:null,topics:[]});
 if(path.endsWith("/me/sessions"))return Response.json(sessions);
 if(path.endsWith("/me/cli-sessions"))return Response.json({items:[]});
 return Response.json({error:"not_found"},{status:404});
};
function mount(path,section){
 pushUrl(path);
 flushSync(()=>root.render(<MotionFeatures><QueryClientProvider client={query}>
   <TooltipProvider><ReauthProvider userId={me.id}>{section}</ReauthProvider></TooltipProvider>
 </QueryClientProvider></MotionFeatures>));
}
try {
 installNavigation();
 for(const [path,element] of [
   ["/account",<AccountSection route="/account" me={me} onMeChanged={async()=>{}} />],
   ["/security",<SecuritySection route="/security" me={me} onLogout={()=>{}} />],
 ]){
   mount(path,element);
   if(!document.querySelector('header[data-phone-title="large"]'))throw Error(path+" lost large title");
 }
 for(const [tab,detail,section] of [
   ["/account/notifications","history",<AccountSection route="/account/notifications" me={me} onMeChanged={async()=>{}} />],
   ["/security/sessions","all",<SecuritySection route="/security/sessions" me={me} onLogout={()=>{}} />],
 ]){
   mount(tab,section);
   await pause(60);
   const bar=nav();
   const wide=matchMedia("(min-width: 768px)").matches;
   if(Boolean(bar)!==wide)throw Error(tab+" wrong section layout");
   const target=tab+"/"+detail;
   const link=()=>document.querySelector('a[href="'+target+'"]');
   await until(link,"Missing link to "+target);
   link().click();
   await until(()=>location.pathname===target && stage()?.dataset.viewKey==="below/"+target && stage()?.dataset.stageMotion==="forward",tab+" lost forward transition");
   if(nav()!==bar || (wide && bar.querySelector('[aria-current="page"]')?.getAttribute("href")!==tab))
     throw Error(tab+" lost parent navigation");
   appBack();
   await until(()=>location.pathname===tab && nav()===bar && stage()?.dataset.stageMotion==="back",tab+" lost return transition");
 }
 document.body.dataset.result="PASS";
} catch(e){document.body.dataset.result=String(e)}
`,
      ["375,812", "820,1180", "1180,820", "1440,900"],
    );
    expect(results).toEqual(["PASS", "PASS", "PASS", "PASS"]);
  },
  fixtureTimeout(4),
);

import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, runFixture, source } from "./browser-fixture";

test.skipIf(!chrome)(
  "the guide waits for idle, reads the real onboarding contract, keeps account state separate and starts an authorized tour",
  async () => {
    const sizes = ["375,812", "820,1180", "1180,820", "1440,900"];
    const results = await runFixture(
      `
import {createRoot} from "react-dom/client";
import {LazyMotion,domAnimation} from "motion/react";
import {QueryClient,QueryClientProvider} from ${source("../node_modules/@tanstack/react-query/build/modern/index.js")};
import { ReauthProvider } from ${source("features/account/reauth/reauth-context.tsx")};
import { GettingStartedScreen } from ${source("features/getting-started/getting-started-screen.tsx")};
import {useGettingStartedLauncher} from ${source("features/getting-started/launcher.ts")};
import {useGettingStarted} from ${source("features/getting-started/use-getting-started.ts")};
import {selectGettingStartedAccount,openGettingStarted,closeGettingStarted} from ${source("features/getting-started/store.ts")};
import {useGettingStartedCallout} from ${source("features/getting-started/setup-card.tsx")};
import {setTourContext,useTourActive,clearTour,endTour} from ${source("features/tours/store.ts")};
import {memoryKey} from ${source("features/getting-started/model.ts")};
import {TooltipProvider} from ${source("ui/tooltip.tsx")};

const userId="11111111-1111-4111-8111-111111111111";
const priorDevice=window.innerWidth===820;
const progress={version:3,outcome:priorDevice?"completed":null,show:!priorDevice,github:{organization:"example-org",invites:true},appRouteSuffix:null,appRouteInternalSuffix:null};
const queryClient=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:30000}}});
let destination="",writes=0;
const root=createRoot(document.getElementById("root"));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const button=text=>[...document.querySelectorAll("button")].find(e=>e.textContent.includes(text)||e.getAttribute("aria-label")===text);
async function wait(condition,message){
 for(let n=0;n<200;n++){
  if(condition())return;
  await delay(25);
 }
 throw Error(message+" "+JSON.stringify([...document.querySelectorAll("button")].map(x=>x.textContent)));
}
function Guide(){
 const setup=useGettingStarted();
 const touring=useTourActive();
 useGettingStartedLauncher(setup,touring);
 const card=useGettingStartedCallout();
 return <><ul>{card}</ul><GettingStartedScreen setup={setup}/></>;
}
window.fetch=async (url,init)=>{
 if(url.endsWith("/me/onboarding")){
  if(init.method==="PUT"){
   const input=JSON.parse(init.body);
   if(input.version!==3||input.outcome!=="dismissed")throw Error("wrong revision");
   writes++;
   return Response.json({...progress,show:false,outcome:input.outcome});
  }
  return Response.json(progress);
 }
 if(url.endsWith("/me/passkeys")||url.endsWith("/me/identities"))return Response.json([]);
 if(url.endsWith("/me/mfa"))return Response.json({available:true,totpEnabled:false,confirmedAt:null,recoveryCodesRemaining:0});
 if(url.endsWith("/auth/oauth/providers"))return Response.json([{provider:"github",configured:true},{provider:"discord",configured:false}]);
 return Response.json({}, {status:503});
};
try{
 selectGettingStartedAccount(userId);
 setTourContext({roles:["member"],navigate:href=>{destination=href;}});
 const field=document.createElement("input");
 document.body.append(field);field.focus();
 root.render(<LazyMotion features={domAnimation}><QueryClientProvider client={queryClient}><TooltipProvider><ReauthProvider userId={userId}><Guide/></ReauthProvider></TooltipProvider></QueryClientProvider></LazyMotion>);
 await delay(1400);
 if(document.querySelector("[role=dialog]"))throw Error("covered an active input");
 field.blur();
 await wait(()=>button("看看怎麼用"),"automatic opening");
 for(const name of ["passkey","mfa","linked","install"])if(!document.querySelector("[data-getting-started="+name+"]"))throw Error("missing "+name);
 if(!document.body.textContent.includes("example-org")||document.body.textContent.includes("Discord"))throw Error("provider mismatch");
 button("看看怎麼用").click();
 await wait(()=>button("開始邀請外部人員"),"missing guest invitation");
 button("開始邀請外部人員").click();
 await wait(()=>destination==="/services/routes"&&!document.querySelector("[role=dialog]"),"tour handoff");
 endTour();clearTour();
 await wait(()=>button("7 天內不再顯示"),"missing setup callout");
 button("7 天內不再顯示").click();
 await wait(()=>writes===(priorDevice?0:1)&&!button("7 天內不再顯示"),"snooze not saved");
 setTourContext({roles:[],navigate:()=>{throw Error("unavailable tour")}});openGettingStarted();
 await wait(()=>document.querySelector("[role=dialog]"),"account menu reopen");
 await wait(()=>!button("看看怎麼用"),"unavailable tours shown");
 closeGettingStarted();
 selectGettingStartedAccount("other");
 if(!JSON.parse(localStorage.getItem(memoryKey(userId))).cardHiddenUntil||localStorage.getItem(memoryKey("other")))throw Error("account isolation");
 document.body.dataset.result="PASS";
}catch(error){document.body.dataset.result=String(error);}
`,
      sizes,
    );
    expect(results).toEqual(sizes.map(() => "PASS"));
  },
  fixtureTimeout(4),
);

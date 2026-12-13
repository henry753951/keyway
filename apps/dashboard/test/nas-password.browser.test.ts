import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, runFixture, source } from "./browser-fixture";

// Synthetic WebAuthn only. The real vault code encrypts and decrypts in Chromium.
test.skipIf(!chrome)(
  "SMB generation waits for confirmation, seals once and hides a revealed password",
  async () => {
    const sizes = ["375,812", "820,1180", "1180,820", "1440,900"];
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { LazyMotion, domAnimation } from "motion/react";
import { PasswordView } from ${source("features/nas/password-view.tsx")};
import { SavedPassword } from ${source("features/nas/saved-password.tsx")};
import { Section } from ${source("ui/list.tsx")};
import { TooltipProvider } from ${source("ui/tooltip.tsx")};
import { ReauthProvider } from ${source("features/account/reauth/reauth-context.tsx")};

const userId="11111111-1111-4111-8111-111111111111";
const account={userId,linked:true,nasUid:1027,username:"example",tier:"MEMBER",status:"ACTIVE",version:2,passwordSetAt:null,errorCode:null};
const setAt="2026-12-01T00:00:00.000Z";
let saved, password, writes=0, assertions=0;
const mockPrf=crypto.getRandomValues(new Uint8Array(32));
class TestCredential {
  id="test-credential";
  static parseRequestOptionsFromJSON(){return {};}
  getClientExtensionResults(){return {prf:{results:{first:mockPrf.slice().buffer}}};}
  toJSON(){return {id:this.id,clientExtensionResults:{prf:{private:true}}};}
}
Object.defineProperty(window,"PublicKeyCredential",{value:TestCredential});
Object.defineProperty(navigator,"credentials",{value:{get:async({publicKey})=>{
  if(!publicKey.extensions.prf.eval?.first)throw Error("PRF missing");
  assertions++;
  return new TestCredential();
}}});
window.fetch=async (path,init)=>{
 const body=JSON.parse(init.body);
 if(path.endsWith("/options"))return Response.json({challengeId:userId,options:{challenge:"test"},salts:saved?[{credentialId:"test-credential",prfSalt:saved.prfSalt}]:[]});
 if(path.endsWith("/password") && init.method==="PUT"){
   writes++;
   if(!body.vault?.sealed || body.vault.credential.clientExtensionResults.prf || body.version!==account.version)
     throw Error("invalid sealed change");
   password=body.password;
   saved=body.vault.sealed;
   return Response.json({...account,passwordSetAt:setAt,version:3});
 }
 if(path.endsWith("/reveal")&&!body.credential.clientExtensionResults.prf)return Response.json(saved);
 throw Error("unexpected request");
};
const root=createRoot(document.getElementById("root"));
const render=children=>root.render(<LazyMotion features={domAnimation}><TooltipProvider><ReauthProvider userId={userId}>{children}</ReauthProvider></TooltipProvider></LazyMotion>);
const button=label=>[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===label||b.getAttribute("aria-label")===label);
async function wait(check,label){
 for(let i=0;i<200;i++){
   if(check())return;
   await new Promise(r=>setTimeout(r,20));
 }
 throw Error(label);
}
async function click(label){await wait(()=>button(label),label);button(label).click();}
try {
 render(<PasswordView account={account} crumbs={[]} onDone={()=>render(<Section label="掛載"><SavedPassword userId={userId} setAt={setAt}/></Section>)} onUnknown={()=>{throw Error("unknown")}}/>);
 await click("產生並設定新密碼");
 await wait(()=>button("產生並設定"),"confirmation");
 if(writes||assertions)throw Error("changed before confirmation");
 await click("產生並設定");
 await wait(()=>document.body.textContent.includes("已用 Passkey 加密保存"),"encrypted change");
 if(writes!==1||assertions!==1||password?.length!==24||JSON.stringify(saved).includes(password))throw Error("sealed change");
 await click("完成");
 await wait(()=>button("用 Passkey 顯示密碼"),"reveal control");
 if(document.body.textContent.includes(password))throw Error("still displayed");
 await click("用 Passkey 顯示密碼");
 await wait(()=>button("隱藏密碼"),"revealed");
 if(writes!==1||assertions!==2||!document.body.textContent.includes(password))throw Error("reveal check");
 Object.defineProperty(document,"visibilityState",{value:"hidden",configurable:true});
 document.dispatchEvent(new Event("visibilitychange"));
 await wait(()=>!document.body.textContent.includes(password),"auto hide");
 document.body.dataset.result="PASS";
} catch(error){document.body.dataset.result=String(error);}
`,
      sizes,
    );
    expect(results).toEqual(sizes.map(() => "PASS"));
  },
  fixtureTimeout(4),
);

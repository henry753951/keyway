import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { BackToKeyway } from "@/components/back-to-keyway";
import { Button } from "@/components/ui/button";
import { ReauthDialog } from "./reauth-dialog";

/**
 * 確認是你本人 on behalf of a sign-in step (an OIDC app asking for a fresh sign-in): the same dialog
 * as for sensitive account changes, then back to the validated continuation URL. Cancelling
 * leaves the sign-in where it was; nothing is approved here.
 */
export function ReauthContinuePage({ userId, returnTo }: { userId: string; returnTo: string }) {
  const [asking, setAsking] = useState(true);
  return (
    <div className="w-full max-w-sm text-center">
      <BrandMark className="mx-auto size-11" />
      <h1 className="mt-5 text-xl font-semibold">確認是你本人</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        應用要求再驗證一次，完成後回到應用。
      </p>
      {!asking && (
        <>
          <output className="mt-4 block text-sm leading-6">已取消，應用沒有取得任何權限。</output>
          <Button className="mt-5 rounded-full" onClick={() => setAsking(true)}>
            <RotateCcw />
            重新驗證
          </Button>
          <BackToKeyway quiet className="mt-2 flex w-fit mx-auto" />
        </>
      )}
      <ReauthDialog
        mode="general"
        open={asking}
        userId={userId}
        onDone={(ok) => {
          if (ok) window.location.assign(returnTo);
          else setAsking(false);
        }}
      />
    </div>
  );
}

import { useEffect, useState } from "react";
import { Button } from "@/ui/button";
import { guestApi, type LinkInfo } from "./client";
import { GuestShell, StayPicker, StepHeading } from "./guest-shell";
import { stepOfNext } from "./guest-sign-in-screen";
import { useLang, words } from "./i18n";
import { PendingIndicator } from "@/ui/loading";

/**
 * The emailed link (/g/l/<token>). Opening it changes nothing (mail scanners open links); 繼續
 * signs in, and only in the browser that asked for the code.
 */
export function GuestLinkScreen({ token }: { token: string }) {
  const { lang, toggle } = useLang();
  const t = words[lang];
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "expired" | "other" | "done">("loading");
  const [stay, setStay] = useState(86_400);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState("");

  useEffect(() => {
    void guestApi.link(token).then((answer) => {
      if (!answer.ok) return setState("expired");
      setInfo(answer.data);
      setStay(answer.data.stay.default);
      setState(answer.data.sameBrowser ? "ready" : "other");
    });
  }, [token]);

  async function proceed() {
    if (busy) return;
    setBusy(true);
    const answer = await guestApi.useLink(token, stay);
    setBusy(false);
    if (!answer.ok) return setState(answer.error === "other_browser" ? "other" : "expired");
    if (answer.data.next === "redirect") return window.location.assign(answer.data.url);
    if ((answer.data.next === "name" || answer.data.next === "request") && answer.data.f)
      return window.location.replace("/gateway/sign-in?f=" + encodeURIComponent(answer.data.f));
    const step = stepOfNext(answer.data);
    setOutcome(
      step === "member"
        ? t.memberEmail
        : step === "denied"
          ? t.denied(info?.app ?? "")
          : t.requestTitle(info?.app ?? ""),
    );
    setState("done");
  }

  return (
    <GuestShell step={state} lang={lang} t={t} onLang={toggle}>
      {state === "loading" ? (
        <div className="flex justify-center py-16">
          <PendingIndicator pending />
        </div>
      ) : state === "expired" ? (
        <StepHeading title={t.linkExpired} />
      ) : state === "other" ? (
        <StepHeading title={t.linkTitle(info?.app ?? "")} line={t.linkOtherBrowser} />
      ) : state === "done" ? (
        <StepHeading title={outcome} />
      ) : (
        <>
          <StepHeading title={t.linkTitle(info!.app)} line={t.linkAs(info!.email)} />
          <StayPicker t={t} choices={info!.stay.choices} value={stay} onChange={setStay} />
          <Button
            onClick={() => void proceed()}
            pending={busy}
            className="mt-6 h-12 w-full rounded-2xl text-[15px] active:scale-[0.985]"
          >
            {t.continue}
          </Button>
        </>
      )}
    </GuestShell>
  );
}

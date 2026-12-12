import { useQuery } from "@tanstack/react-query";
import { PendingIndicator } from "@/ui/loading";
import { guestApi } from "./client";
import { GuestHome } from "./guest-home";
import { GuestLinkScreen } from "./guest-link-screen";
import { GuestShell, StepHeading, TextAction } from "./guest-shell";
import { GuestSignInScreen } from "./guest-sign-in-screen";
import { useLang, words } from "./i18n";

export default function GuestEntry({ path }: { path: string }) {
  if (path === "/gateway/sign-in") return <GuestSignInScreen />;
  if (path.startsWith("/g/l/")) return <GuestLinkScreen token={path.slice("/g/l/".length)} />;
  return <GuestAccount />;
}
function GuestAccount() {
  const { lang, toggle } = useLang();
  const t = words[lang];
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["guest", "me"],
    queryFn: guestApi.me,
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
  const login = () => window.location.replace("/login");
  if (data?.ok) return <GuestHome me={data.data} onSignedOut={login} />;
  const expired = data?.status === 401;
  return (
    <GuestShell step={isLoading ? "loading" : "signed-out"} lang={lang} onLang={toggle} t={t}>
      {isLoading ? (
        <PendingIndicator pending />
      ) : (
        <>
          <StepHeading title={expired ? t.signedOut : t.network} />
          <div className="mt-6 text-center">
            <TextAction onClick={expired ? login : () => void refetch()}>
              {expired ? t.memberSignIn : t.retry}
            </TextAction>
          </div>
        </>
      )}
    </GuestShell>
  );
}

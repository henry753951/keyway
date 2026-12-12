import { ArrowUpRight, LogOut } from "lucide-react";
import { useState } from "react";
import { NavigationRow } from "@/ui/list";
import { Section, ValueRow } from "@/ui/list";
import { Button } from "@/ui/button";
import { guestApi, type GuestMe } from "./client";
import { GuestShell, StepHeading, TextAction } from "./guest-shell";
import { dateIn, useLang, words } from "./i18n";
import { DelayedSpinner, useDelayedPending } from "@/ui/loading";

/**
 * What an external person sees on Keyway: who they are, the apps they may open, and 登出 (which
 * ends every app at once). Never the dashboard.
 */
export function GuestHome({ me, onSignedOut }: { me: GuestMe; onSignedOut: () => void }) {
  const { lang, toggle } = useLang();
  const t = words[lang];
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const slow = useDelayedPending(busy);
  return (
    <GuestShell step="me" lang={lang} t={t} onLang={toggle}>
      <StepHeading
        title={me.name ?? me.email}
        line={[
          me.name ? me.email : null,
          me.persistent ? t.until(dateIn(lang, me.expiresAt)) : t.sessionOnly,
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <Section caption={t.apps} className="mt-8 mb-0">
        {me.apps.length ? (
          me.apps.map((app) => (
            <NavigationRow
              key={app.url}
              href={app.url}

              title={app.name}
              subtitle={app.expiresAt ? t.accessUntil(dateIn(lang, app.expiresAt)) : undefined}
              chevron={false}
              trailing={
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              }
            />
          ))
        ) : (
          <ValueRow label={t.noApps} disabled />
        )}
      </Section>
      <Button
        variant="outline"
        disabled={slow}
        aria-disabled={busy || undefined}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          setFailed(false);
          const answer = await guestApi.signOut();
          setBusy(false);
          if (!answer.ok && answer.status !== 401) return setFailed(true);
          onSignedOut();
        }}
        className="mt-8 h-12 w-full rounded-2xl text-[15px]"
      >
        <DelayedSpinner pending={busy} fallback={<LogOut />} />
        {t.signOut}
      </Button>
      {failed && <p role="alert">{t.network}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{t.signOutHint}</p>
      <div className="mt-6 text-center">
        <TextAction onClick={onSignedOut}>{t.memberSignIn}</TextAction>
      </div>
    </GuestShell>
  );
}

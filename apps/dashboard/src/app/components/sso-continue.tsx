import { ArrowRight } from "lucide-react";

/** Shown when Keyway was opened by an app's sign-in: the way back to it. */
export function SsoContinue({ href }: { href: string }) {
  return (
    <section
      aria-label="單一登入"
      className="mb-6 flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm">你已登入，可以返回剛才要求登入的應用。</p>
      <a
        href={href}
        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        返回應用
        <ArrowRight className="size-4" aria-hidden />
      </a>
    </section>
  );
}

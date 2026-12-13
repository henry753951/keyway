import { AppLaunchLink } from "@/components/app-launch-link";
import { useDelayedPending } from "@/ui/loading";
import { ArrowUpRight, Star } from "lucide-react";
import { useId } from "react";
import type { DirectoryApp } from "@/api/contract";
import { ApplicationIcon } from "@/components/application-icon";
import { LinkIcon } from "@/components/link-icon";
import { cn } from "@/ui/lib/utils";

/** What an app is, in the three kinds members know (書籤 · 單一登入 · 自架服務), not protocols. */
export const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "單一登入",
  SAML: "單一登入",
  FORWARD_AUTH: "自架服務",
  BOOKMARK: "書籤",
};

const hostOf = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

const trailingButton =
  "relative z-10 grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-inset disabled:opacity-50 data-[state=open]:bg-muted data-[state=open]:text-foreground";

/**
 * One app as a row of the launcher's groups (docs/UI-PATTERNS.md §3, §7): icon · name · one
 * short line · star · open. The whole row is a normal new-tab link; the star is a separate button
 * on top of it. Other addresses (and a maintenance alternative) are shortcuts under its line.
 */
export function AppRow({
  app,
  saving,
  onFavorite,
  onOpen,
  showOwner = false,
}: {
  app: DirectoryApp;
  saving: boolean;
  /** 成員的應用: whose app it is, before its line. */
  showOwner?: boolean;
  onFavorite: () => void;
  onOpen: () => void;
}) {
  const noteId = useId();
  // favorite() refuses a second save at once; the star greys out only past 300 ms.
  const slow = useDelayedPending(saving);
  const open = {
    target: "_blank",
    rel: "noopener noreferrer",
    onClick: onOpen,
    onAuxClick: (event: React.MouseEvent) => {
      if (event.button === 1) onOpen();
    },
  } as const;
  // The maintenance page's alternative first, then the app's other addresses.
  const extra = [
    ...(app.maintenance?.alternativeUrl
      ? [
          {
            id: "alternative",
            label: "替代入口",
            url: app.maintenance.alternativeUrl,
            iconId: null,
            iconGlyph: null,
          },
        ]
      : []),
    ...app.links,
  ];
  const opener = (
    <span className="grid size-10 shrink-0 place-items-center" aria-hidden>
      <ArrowUpRight className="size-4 text-muted-foreground/70 transition-colors group-hover/open:text-foreground" />
    </span>
  );
  return (
    <li>
      <div className="group/open relative flex items-center gap-3 pl-4 transition-colors has-[a.app-open:hover]:bg-muted/50 has-[a.app-open:focus-visible]:rounded-[20px] has-[a.app-open:focus-visible]:bg-muted/70 has-[a.app-open:focus-visible]:outline-2 has-[a.app-open:focus-visible]:-outline-offset-2 has-[a.app-open:focus-visible]:outline-ring">
        <ApplicationIcon app={app} />
        <div className="flex min-h-[3.75rem] min-w-0 flex-1 items-center gap-1 py-2.5 pr-2 [li+li_&]:border-t [li+li_&]:border-border/80">
          <div className="min-w-0 flex-1">
            {app.url ? (
              <AppLaunchLink
                href={app.url}
                {...open}
                aria-label={`開啟${app.name}（新分頁）`}
                aria-describedby={app.maintenance ? noteId : undefined}
                className="app-open block truncate text-[15px] font-medium outline-none after:absolute after:inset-0 after:content-['']"
              >
                {app.name}
              </AppLaunchLink>
            ) : (
              // No address has been configured yet.
              <span className="block truncate text-[15px] font-medium text-muted-foreground">
                {app.name}
              </span>
            )}
            {app.maintenance ? (
              <span id={noteId} className="block truncate text-[13px] text-warning">
                維護中 · {app.maintenance.reason}
              </span>
            ) : (
              <span className="block truncate text-[13px] text-muted-foreground">
                {app.url
                  ? [showOwner && app.owner?.name, app.description || kindNames[app.type]]
                      .filter(Boolean)
                      .join(" · ")
                  : "尚未設定網域"}
              </span>
            )}
            {/* Other addresses stay in view: small shortcuts under the line, above the row's link. */}
            {extra.length > 0 && (
              <ul
                aria-label={`${app.name}的其他連結`}
                className="relative z-10 mt-1.5 flex flex-wrap gap-x-1.5 gap-y-4"
              >
                {extra.map((link) => (
                  <li key={link.id} className="inline-flex min-w-0 max-w-full">
                    <AppLaunchLink
                      href={link.url}
                      {...open}
                      aria-label={`開啟${app.name}的${link.label}（新分頁）`}
                      title={hostOf(link.url)}
                      className="relative inline-flex h-7 max-w-full items-center gap-1 rounded-full bg-muted px-3 text-[13px] font-medium text-foreground transition-colors outline-none before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                    >
                      <LinkIcon appId={app.id} link={link} className="-ml-1 mr-0.5" />
                      <span className="truncate">{link.label}</span>
                      <ArrowUpRight
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    </AppLaunchLink>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            data-tour="app-favorite"
            aria-label={`${app.favorite ? "取消收藏" : "收藏"}${app.name}`}
            aria-pressed={app.favorite}
            disabled={slow}
            onClick={onFavorite}
            className={trailingButton}
          >
            <Star
              className={cn("size-[18px]", app.favorite && "fill-warning text-warning")}
              aria-hidden
            />
          </button>
          {opener}
        </div>
      </div>
    </li>
  );
}

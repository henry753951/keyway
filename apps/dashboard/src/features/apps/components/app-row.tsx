import { LinkIcon } from "@/components/link-icon";
import { ArrowUpRight, ChevronDown, Star } from "lucide-react";
import { useId } from "react";
import type { DirectoryApp } from "@/api/contract";
import { ApplicationIcon } from "@/components/application-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "OIDC",
  SAML: "SAML",
  FORWARD_AUTH: "前置驗證",
  BOOKMARK: "外部連結",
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
  "relative z-10 grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none disabled:opacity-50 data-[state=open]:bg-muted data-[state=open]:text-foreground";

/**
 * One app as a row of the launcher's groups (docs/UI-PATTERNS.md §3, §7): icon · name · one
 * short line · star · open. The whole row is a normal new-tab link; the star (and the menu of
 * other addresses, when the app has some) are separate buttons on top of it.
 */
export function AppRow({
  app,
  saving,
  onFavorite,
  onOpen,
}: {
  app: DirectoryApp;
  saving: boolean;
  onFavorite: () => void;
  onOpen: () => void;
}) {
  const noteId = useId();
  const hasLinks = app.links.length > 0;
  const open = {
    target: "_blank",
    rel: "noopener noreferrer",
    onClick: onOpen,
    onAuxClick: (event: React.MouseEvent) => {
      if (event.button === 1) onOpen();
    },
  } as const;
  return (
    <li className="group/app relative flex items-center gap-3 pl-4 transition-colors has-[a.app-open:hover]:bg-muted/50 has-[a.app-open:focus-visible]:bg-muted/70">
      <ApplicationIcon app={app} />
      <span className="flex min-h-[3.75rem] min-w-0 flex-1 items-center gap-1 py-2.5 pr-2 [li+li_&]:border-t [li+li_&]:border-border/80">
        <span className="min-w-0 flex-1">
          <a
            href={app.url}
            {...open}
            aria-label={`開啟${app.name}（新分頁）`}
            aria-describedby={app.maintenance ? noteId : undefined}
            className="app-open block truncate text-[15px] font-medium outline-none after:absolute after:inset-0 after:content-['']"
          >
            {app.name}
          </a>
          {app.maintenance ? (
            <span id={noteId} className="block truncate text-[13px] text-warning">
              維護中 · {app.maintenance.reason}
            </span>
          ) : (
            <span className="block truncate text-[13px] text-muted-foreground">
              {[app.section === "member" && app.owner?.name, app.description || kindNames[app.type]]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </span>
        <button
          type="button"

          aria-label={`${app.favorite ? "取消收藏" : "收藏"}${app.name}`}
          aria-pressed={app.favorite}
          disabled={saving}
          onClick={onFavorite}
          className={trailingButton}
        >
          <Star
            className={cn("size-[18px]", app.favorite && "fill-warning text-warning")}
            aria-hidden
          />
        </button>
        {hasLinks || app.maintenance?.alternativeUrl ? (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={`${app.name}的其他連結`} className={trailingButton}>
              <ChevronDown className="size-[18px]" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-64 max-w-[calc(100vw-2rem)] rounded-xl border-0 p-1.5 shadow-lg"
            >
              <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
                {app.name}
              </DropdownMenuLabel>
              {[
                ...(app.maintenance?.alternativeUrl
                  ? [{ id: "alternative", label: "替代入口", url: app.maintenance.alternativeUrl }]
                  : []),
                ...app.links,
              ].map((link) => (
                <DropdownMenuItem key={link.id} asChild className="min-h-11 rounded-lg px-2.5">
                  <a href={link.url} {...open}>
                    {"iconId" in link && <LinkIcon appId={app.id} link={link} />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{link.label}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">
                        {hostOf(link.url)}
                      </span>
                    </span>
                    <ArrowUpRight className="size-3.5" aria-hidden />
                    <span className="sr-only">（新分頁）</span>
                  </a>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className="grid size-10 shrink-0 place-items-center" aria-hidden>
            <ArrowUpRight className="size-4 text-muted-foreground/70 transition-colors group-has-[a.app-open:hover]/app:text-foreground" />
          </span>
        )}
      </span>
    </li>
  );
}

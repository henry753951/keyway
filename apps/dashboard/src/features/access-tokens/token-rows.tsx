import { Bot, ChevronRight, KeyRound } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { ApiError } from "@/api/client";
import { Chip, type ResourceChip } from "@/components/resource-list";
import { isPlainClick } from "@/lib/navigate";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { expired, idle, tokenErrors, type AccessToken } from "./client";

export const tokenFailure = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.code && tokenErrors[error.code]
    ? tokenErrors[error.code]!
    : errorMessage(error, fallback);

/** Days left when a working token expires within 14 days, else null. */
export function expiresSoon(token: AccessToken, now = Date.now()): number | null {
  if (token.revokedAt || token.expiresAt === null) return null;
  const left = Date.parse(token.expiresAt) - now;
  return left > 0 && left <= 14 * 86_400_000 ? Math.ceil(left / 86_400_000) : null;
}

export function stateChips(token: AccessToken, admin: boolean): ResourceChip[] {
  return [
    ...(token.revokedAt
      ? [{ label: "已撤銷" }]
      : expired(token)
        ? [{ label: "已過期" }]
        : idle(token)
          ? [{ label: "90 天以上未使用", tone: "warn" as const }]
          : []),
    ...(expiresSoon(token) === null
      ? []
      : [{ label: `${expiresSoon(token)} 天內到期`, tone: "warn" as const }]),
    ...(admin
      ? [{ label: token.owner ? token.owner.displayName : "服務權杖", tone: "info" as const }]
      : []),
    ...(!token.revokedAt && token.expiresAt === null ? [{ label: "永不過期" }] : []),
    ...(token.rateLimit ? [{ label: `每分鐘 ${token.rateLimit} 次` }] : []),
  ];
}

/** A frameless list row: name and chips, prefix and the apps it can call; opens the token. */
export function TokenRow({
  token,
  admin,
  href,
  onOpen,
  index,
  appear,
}: {
  token: AccessToken;
  admin: boolean;
  href: string;
  onOpen: () => void;
  index: number;
  /** Rise in on the first load only; filters show rows at once. */
  appear: boolean;
}) {
  const reduced = useReducedMotion();
  const muted = Boolean(token.revokedAt) || expired(token);
  const Icon = token.owner ? KeyRound : Bot;
  return (
    <m.li
      initial={reduced || !appear ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index, 8) * 0.035, ease: [0.22, 1, 0.36, 1] }}
    >
      <a
        href={href}
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          onOpen();
        }}
        className="group flex min-h-16 items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-2xl sm:px-3"
      >
        <span
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-2xl bg-muted",
            muted ? "text-muted-foreground" : "text-foreground/80",
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span
              className={cn("text-[15px] font-medium break-all", muted && "text-muted-foreground")}
            >
              {token.name}
            </span>
            {stateChips(token, admin).map((chip) => (
              <Chip key={chip.label} {...chip} />
            ))}
          </span>
          <span className="mt-0.5 block text-[13px] [overflow-wrap:anywhere] text-muted-foreground">
            <span className="font-mono">{token.prefix}…</span>
            {token.routes.length > 0 &&
              ` · ${token.routes.map((route) => route.hostname).join(" · ")}`}
          </span>
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden
        />
      </a>
    </m.li>
  );
}

import { Bot, KeyRound } from "lucide-react";
import { Row } from "@/ui/list";
import { ApiError } from "@/api/client";
import { Chip, type ResourceChip } from "@/components/resource-list";
import { errorMessage } from "@/lib/errors";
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
  const muted = Boolean(token.revokedAt) || expired(token);
  const Icon = token.owner ? KeyRound : Bot;
  return (
    <Row
      href={href}
      onNavigate={onOpen}
      index={index}
      appear={appear}
      muted={muted}
      icon={Icon}
      label={token.name}
      badges={stateChips(token, admin).map((chip) => (
        <Chip key={chip.label} {...chip} />
      ))}
      detailLines={2}
      detail={
        <>
          <span className="font-mono">{token.prefix}…</span>
          {token.routes.length > 0 &&
            ` · ${token.routes.map((route) => route.hostname).join(" · ")}`}
        </>
      }
    />
  );
}

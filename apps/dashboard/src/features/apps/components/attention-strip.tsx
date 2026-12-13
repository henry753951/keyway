import { ChevronRight, KeyRound, X } from "lucide-react";
import { useState } from "react";
import { getPasskeys } from "@/api/client";
import { PasskeyIcon } from "@/components/passkey-icon";
import { getTokens } from "@/features/access-tokens/client";
import { workspaceAttention, type Attention } from "@/features/overview/model";
import { useResource } from "@/hooks/use-resource";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";

const DISMISSED_KEY = "keyway:attention-dismissed";
const iconOf: Record<string, typeof KeyRound> = { passkey: PasskeyIcon, tokens: KeyRound };

/** An item is dismissed as it reads now: a new count or name brings it back. */
const stamp = (item: Attention) => `${item.id}|${item.title}`;

function readDismissed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function writeDismissed(stamps: string[]) {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(stamps.slice(-20)));
  } catch {
    // Blocked storage: dismissing lasts for this visit only.
  }
}

/**
 * What waits on the person, between the search and the apps: a missing Passkey or an expiring
 * token. Nothing to do, nothing shown. One inset row each, opening the page where it is fixed;
 * each can be dismissed.
 */
export function AttentionStrip() {
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [tokens] = useResource((signal) => getTokens("me", signal), ["access-tokens", "me"]);
  const [dismissed, setDismissed] = useState(readDismissed);
  const items = workspaceAttention({
    passkeys: passkeys.status === "ready" ? passkeys.value.length : null,
    tokens: tokens.status === "ready" ? tokens.value.items : null,
  }).filter((item) => !dismissed.includes(stamp(item)));
  if (!items.length) return null;

  function dismiss(item: Attention) {
    const next = [...dismissed, stamp(item)];
    setDismissed(next);
    writeDismissed(next);
  }
  return (
    <ul
      aria-label="待處理"
      className="mb-6 overflow-hidden group-surface bg-card motion-safe:animate-in motion-safe:fade-in-0"
    >
      {items.map((item) => {
        const Icon = iconOf[item.id] ?? KeyRound;
        return (
          <li key={item.id} className="flex items-center [&+&]:border-t [&+&]:border-border/80">
            <AppLink
              href={item.href}
              className="group flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2 pl-4 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none"
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-[9px]",
                  item.tone === "info" ? "bg-accent text-link" : "bg-warning-soft text-warning",
                )}
              >
                <Icon className="size-[18px]" />
              </span>
              <span className="min-w-0 flex-1 truncate text-[15px]">{item.title}</span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
            </AppLink>
            <button
              type="button"
              onClick={() => dismiss(item)}
              aria-label={`略過：${item.title}`}
              className="grid size-11 shrink-0 place-items-center text-muted-foreground hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

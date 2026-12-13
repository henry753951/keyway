import { Ticket } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Callout, CalloutStack } from "@/ui/callout";
import { getTokens } from "@/features/access-tokens/client";
import { useGettingStartedCallout } from "@/features/getting-started/setup-card";
import { useTourActive } from "@/features/tours";
import { workspaceAttention, type Attention } from "@/features/overview/model";
import { useResource } from "@/hooks/use-resource";

const DISMISSED_KEY = "keyway:attention-dismissed";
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

/** The setup callout includes Passkey enrollment. Keep the search target still during tours. */
export function AttentionStrip() {
  const [tokens] = useResource((signal) => getTokens("me", signal), ["access-tokens", "me"]);
  const [dismissed, setDismissed] = useState(readDismissed);
  const items = workspaceAttention({
    passkeys: null,
    tokens: tokens.status === "ready" ? tokens.value.items : null,
  }).filter((item) => !dismissed.includes(stamp(item)));
  const setup = useGettingStartedCallout();
  const touring = useTourActive();
  if (touring) return null;

  function dismiss(item: Attention) {
    const next = [...dismissed, stamp(item)];
    setDismissed(next);
    writeDismissed(next);
  }
  const cards: ReactNode[] = [
    setup,
    ...items.map((item) => {
      return (
        <Callout
          key={item.id}
          icon={<Ticket />}
          tone={item.tone}
          title={item.title}
          detail={item.detail ?? "到期後，用它的腳本會停止運作"}
          href={item.href}
          dismissLabel={`略過：${item.title}`}
          onDismiss={() => dismiss(item)}
        />
      );
    }),
  ];
  return <CalloutStack label="待處理">{cards}</CalloutStack>;
}

import { Check, ChevronsUpDown, ShieldCheck, UserRound } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { contextDescription, contextLabel, type ConsoleContext } from "../navigation";

const icons = { workspace: UserRound, console: ShieldCheck } as const;

/**
 * 我的工作區 ▾ / 管理主控台 ▾ under the brand (admins only). Members see no control: the plain
 * label would only restate the only context they have.
 */
export function ContextSwitcher({
  context,
  onSwitch,
  className,
}: {
  context: ConsoleContext;
  onSwitch: (to: ConsoleContext) => void;
  className?: string;
}) {
  const Icon = icons[context];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`目前在${contextLabel[context]}，切換`}
        className={cn(
          "flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[13.5px] font-medium transition-colors hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent",
          className,
          // The console's label carries the same accent as the bar on the shell's top edge.
          context === "console" && "bg-marker/70 hover:bg-marker data-[state=open]:bg-marker",
        )}
      >
        <Icon className="size-4 shrink-0 opacity-70" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{contextLabel[context]}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-64">
        {(["workspace", "console"] as const).map((value) => {
          const ItemIcon = icons[value];
          return (
            <DropdownMenuItem
              key={value}
              onSelect={() => value !== context && onSwitch(value)}
              className="items-start gap-3 py-2.5"
            >
              <ItemIcon className="mt-0.5" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{contextLabel[value]}</span>
                <span className="block text-xs text-muted-foreground">
                  {contextDescription[value]}
                </span>
              </span>
              {value === context && <Check className="mt-0.5" aria-label="目前" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { Button } from "@/components/ui/button";
import { isStandalone } from "@/lib/display-mode";
import { cn } from "@/lib/utils";

/**
 * The way into Keyway from a page outside it (an email link, a sign-in step). Installed,
 * this page is the app window itself, so the way back is the main action; in a browser tab
 * it stays a quiet link.
 */
export function BackToKeyway({
  className,
  quiet = false,
}: {
  className?: string;
  /** Beside another main action: always the quiet link. */
  quiet?: boolean;
}) {
  const installed = !quiet && isStandalone();
  return (
    <Button
      asChild
      variant={installed ? "default" : "ghost"}
      className={cn("rounded-full", installed && "h-12 w-full text-[15px]", className)}
    >
      <a href="/">回到 Keyway</a>
    </Button>
  );
}

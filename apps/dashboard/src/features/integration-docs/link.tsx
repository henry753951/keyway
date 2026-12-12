import { BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppLink } from "@/lib/navigate";

export const GATEWAY_DOCS_PATH = "/docs/gateway";

/** The 應用整合 link in 應用路由's header: opens in place; a modified click opens a new tab. */
export function GatewayDocsButton() {
  return (
    <Button asChild variant="ghost" className="rounded-full">
      <AppLink href={GATEWAY_DOCS_PATH} aria-label="應用整合">
        <BookOpen />
        <span className="hidden sm:inline">應用整合</span>
      </AppLink>
    </Button>
  );
}

export * from "@/ui/page-layout";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/ui/button";
import { cn } from "@/ui/lib/utils";
export function RefreshButton({
  onClick,
  refreshing,
}: {
  onClick: () => void;
  refreshing?: boolean;
}) {
  const [spinning, setSpinning] = useState(false);
  useEffect(() => {
    if (!spinning) return;
    const timer = window.setTimeout(() => setSpinning(false), 700);
    return () => window.clearTimeout(timer);
  }, [spinning]);
  return (
    <Button
      variant="ghost"
      size="icon"
      className="rounded-full text-muted-foreground hover:text-foreground"
      onClick={() => {
        setSpinning(true);
        onClick();
      }}
      aria-label="重新整理"
      title="重新整理"
    >
      <RefreshCw
        className={cn(
          "size-4",
          (spinning || refreshing) && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden
      />
    </Button>
  );
}

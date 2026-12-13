import { OverlaySession } from "@/ui/overlay-session";
import { Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import { DeletionReview } from "@/components/deletion-review";
import { InsetGroup, Row } from "@/components/inset-group";
import { errorMessage } from "@/lib/errors";
import { appDeletionLines, deleteApp, getAppDeletion, type AppDeletion } from "./app-deletion";

/**
 * Deleting an entry from its page: the server's preview first (what goes, what stays, and the
 * extra consequences of first-party apps), then the deletion. Never blocked; first-party apps
 * and anything that takes credentials or a served route with it ask for the hold step.
 */
export function DeleteApp({ app, onDeleted }: { app: AdminApp; onDeleted: () => void }) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<AppDeletion | null>(null);

  async function open() {
    setLoading(true);
    try {
      setPreview(await getAppDeletion(app.id));
    } catch (failure) {
      toast.error(errorMessage(failure, "讀不到刪除的影響範圍，請再試一次。"));
    } finally {
      setLoading(false);
    }
  }

  async function remove(): Promise<boolean> {
    try {
      const { removalPending } = await deleteApp(app.id);
      toast.success(
        removalPending
          ? `已刪除「${app.name}」，閘道將在 30 秒內停止提供它的自架服務`
          : `已刪除「${app.name}」`,
      );
      onDeleted();
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法刪除。"));
      return false;
    }
  }

  return (
    <InsetGroup label="刪除">
      <Row icon={Trash2} label="刪除應用" destructive busy={loading} onClick={() => void open()} />
      <OverlaySession value={preview}>
        {(preview, control) => {
          const lines = appDeletionLines(preview);
          return (
            <DeletionReview
              {...control}
              onOpenChange={(next) => !next && setPreview(null)}
              title={`刪除「${preview.app.name}」？`}
              removed={lines.removed}
              kept={lines.kept}
              hold={lines.hold}
              summary={preview.warnings.length ? "第一方應用，刪除會影響下列服務。" : undefined}
              confirmLabel="刪除應用"
              onDelete={remove}
            >
              {preview.warnings.length > 0 && (
                <section
                  aria-label="額外影響"
                  className="grid gap-2 rounded-2xl bg-warning-soft p-4"
                >
                  <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-warning">
                    <TriangleAlert className="size-4" aria-hidden />
                    受影響的服務
                  </h3>
                  <ul className="grid gap-1.5 text-[14px] leading-relaxed text-foreground">
                    {preview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </section>
              )}
            </DeletionReview>
          );
        }}
      </OverlaySession>
    </InsetGroup>
  );
}

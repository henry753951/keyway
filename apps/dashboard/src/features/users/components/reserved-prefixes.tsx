import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Globe } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Row, InsetGroup } from "@/components/inset-group";
import {
  loadPersonalPrefixOverview,
  releaseReservedPrefix,
} from "@/features/account/personal-prefix/client";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
export function ReservedPrefixes() {
  const query = useQuery({
    queryKey: ["admin", "personal-prefixes"],
    queryFn: ({ signal }) => loadPersonalPrefixOverview(signal),
    retry: false,
    staleTime: 0,
  });
  const [selected, select] = useState("");
  const [busy, setBusy] = useState(false);
  const reauth = useReauth();
  async function release() {
    if (busy || !selected) return;
    setBusy(true);
    try {
      await reauth(() => releaseReservedPrefix(selected), "strong");
      select("");
      await query.refetch();
      toast.success("已釋出個人網址");
    } catch (error) {
      if (!(error instanceof ReauthCancelled))
        toast.error(errorMessage(error, "請先確認沒有應用使用這個網址。"));
    } finally {
      setBusy(false);
    }
  }
  if (!query.data?.reserved.length) return null;
  return (
    <InsetGroup
      caption="保留的個人網址"
      info="原帳號已刪除。釋出前請確認相關 DNS、憑證與第三方登入回呼已更新。"
    >
      {query.data.reserved.map(({ prefix }) => (
        <Row key={prefix} label={prefix} icon={Globe} value="釋出" onClick={() => select(prefix)} />
      ))}
      <ConfirmDialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) select("");
        }}
        title={`釋出「${selected}」？`}
        description="其他成員將能使用這個名稱。DNS 與憑證仍需自行管理。"
        confirmLabel="釋出"
        destructive
        busy={busy}
        onConfirm={() => void release()}
      />
    </InsetGroup>
  );
}

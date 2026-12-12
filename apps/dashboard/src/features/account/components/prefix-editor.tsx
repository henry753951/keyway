import { EditSheet } from "@/ui/edit-sheet";
import { FieldRow, insetControl, Section, ValueRow } from "@/ui/list";
import { Input } from "@/ui/input";
import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import {
  changePersonalPrefix,
  previewPersonalPrefix,
  type PrefixPreview,
} from "../personal-prefix/client";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";

const PREFIX_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * 個人網址 (帳號 › 個人網址): two steps, like the deletion review. Step one takes the new name
 * and checks it; step two lists every address that moves (old → new) and only then changes it.
 * Nothing is written before the second step, and the server re-checks the name it is given.
 */
export function PrefixEditor({
  open,
  prefix,
  suffix,
  userId,
  onClose,
  onChanged,
}: {
  open: boolean;
  prefix: string;
  suffix: string;
  /** Set by an administrator for a member; unset for the signed-in member. */
  userId?: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [value, setValue] = useState(prefix);
  const [preview, setPreview] = useState<PrefixPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reauth = useReauth();
  const next = value.trim().toLowerCase();
  const formatOk = PREFIX_PATTERN.test(next);

  function reset() {
    setValue(prefix);
    setPreview(null);
    setError("");
  }

  async function check() {
    if (busy || !formatOk || next === prefix) return;
    setBusy(true);
    setError("");
    try {
      const result = await previewPersonalPrefix(next, userId);
      if (result.problem) setError(problemText(result.problem));
      else setPreview(result);
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法檢查個人網址。"));
    } finally {
      setBusy(false);
    }
  }

  async function change() {
    if (busy || !preview || preview.problem) return;
    setBusy(true);
    setError("");
    try {
      await reauth(
        () => changePersonalPrefix({ prefix: next, expectedPrefix: prefix }, userId),
        "strong",
      );
      toast.success("已更改個人網址");
      await onChanged();
      onClose();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法更改個人網址。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
      title="個人網址"
      description={`應用的網址是 *.<名稱>.${suffix}。請先確認新網址的 DNS 和憑證。更改後舊網址將失效。`}
      submitLabel={preview ? "更改個人網址" : "檢查"}
      busy={busy}
      disabled={preview ? false : !formatOk || next === prefix}
      error={error}
      onSubmit={() => void (preview ? change() : check())}
    >
      {preview ? (
        <Section label="將更改的網址">
          {preview.routes.length === 0 ? (
            <ValueRow label="目前沒有應用使用這個名稱" value={`${prefix} → ${next}`} />
          ) : (
            preview.routes.map((route) => (
              <ValueRow key={route.id} label={route.hostname} value={route.newHostname} />
            ))
          )}
        </Section>
      ) : (
        <Section label="新名稱">
          <FieldRow
            id="personal-prefix"
            label="名稱"
            info="小寫英文字母、數字與連字號，最多 63 字。管理員保留的名稱不能使用。"
          >
            <Input
              id="personal-prefix"
              required
              maxLength={63}
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setError("");
              }}
              className={`${insetControl} font-mono`}
            />
          </FieldRow>
        </Section>
      )}
    </EditSheet>
  );
}

function problemText(problem: string): string {
  switch (problem) {
    case "prefix_reserved":
      return "這個名稱保留給系統使用，請換一個。";
    case "prefix_taken":
      return "這個名稱已被使用，請換一個。";
    case "prefix_is_lab_label":
      return "這個名稱與共享網址相同，請換一個。";
    case "prefix_invalid":
      return "名稱格式不正確。";
    default:
      return "這個名稱無法使用。";
  }
}

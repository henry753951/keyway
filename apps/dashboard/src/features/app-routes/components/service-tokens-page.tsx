import { OverlaySession, type OverlayControl } from "@/ui/overlay-session";
import { ListSkeleton } from "@/components/skeletons";
import { RotationSection } from "@/features/access-tokens/rotation";
import { previousDeadline, rotationNotice } from "@/features/access-tokens/rotation-model";
import { useNow } from "@/hooks/use-now";
import { useQuery } from "@tanstack/react-query";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CheckRows, ChoiceRows } from "@/components/choice-rows";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { Notice } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { CopyButton } from "@/features/nas/copy-button";
import { formatDate } from "@/lib/format-date";
import { errorMessage } from "@/lib/errors";
import {
  createServiceToken,
  loadServiceTokens,
  revokePreviousServiceToken,
  revokeServiceToken,
  rotateServiceToken,
  type AccessToken,
} from "../access-client";
import type { AppRoute } from "../client";

const scopeLabel = { GATEWAY: "經由閘道呼叫", DIRECTORY: "讀取使用者" } as const;
const lifetimes = [
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
  { value: "never", label: "永不過期" },
] as const;

const failure = (error: unknown, fallback: string) =>
  error instanceof ReauthCancelled ? null : errorMessage(error, fallback);

/**
 * 服務權杖 of a route: tokens for the app's own servers. GATEWAY calls the app through the
 * gateway; DIRECTORY reads who may use it (the app directory API). Secrets show once.
 */
export function ServiceTokensPage({ route }: { route: AppRoute }) {
  const guard = useReauth();
  const now = useNow();
  const query = useQuery({
    queryKey: ["route-service-tokens", route.id],
    queryFn: ({ signal }) => loadServiceTokens(route.id, signal),
  });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<AccessToken | null>(null);
  const [secret, setSecret] = useState<{ token: string; name: string; notice?: string } | null>(
    null,
  );
  const active = (query.data ?? []).filter((token) => !token.revokedAt);
  return (
    <>
      <InsetGroup
        caption="服務權杖"
        info="給應用自己的伺服器用：經由閘道呼叫這個應用，或用目錄 API 讀取誰能使用它。只綁定這個自架服務。"
      >
        {query.isPending || query.isError ? (
          <PageState
            skeleton={<ListSkeleton rows={3} />}
            status={query.isError ? "error" : "loading"}
            onRetry={() => void query.refetch()}
          />
        ) : (
          active.map((token) => (
            <Row
              key={token.id}
              icon={KeyRound}
              label={token.name}
              detail={[
                token.scopes.map((scope) => scopeLabel[scope]).join("、"),
                token.lastUsedAt ? `上次使用 ${formatDate(token.lastUsedAt)}` : "尚未使用",
                previousDeadline(token, now) ? "輪替中" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              chevron
              onClick={() => {
                setSecret(null);
                setOpen(token);
              }}
            />
          ))
        )}
        <Row icon={Plus} label="新增服務權杖" action onClick={() => setCreating(true)} />
      </InsetGroup>
      {secret && (
        <>
          <Notice tone="warning" className="mb-3">
            「{secret.name}」的權杖只會顯示這一次，請現在複製保存。
          </Notice>
          <InsetGroup label="新的權杖" footnote={secret.notice}>
            <li className="flex items-center gap-2 py-1.5 pr-2 pl-4">
              <code className="min-w-0 flex-1 font-mono text-[14px] [overflow-wrap:anywhere] select-all">
                {secret.token}
              </code>
              <CopyButton value={secret.token} label="權杖" />
            </li>
          </InsetGroup>
        </>
      )}
      <OverlaySession value={creating ? true : null}>
        {(_, control) => (
          <NewTokenSheet
            control={control}
            onClose={() => setCreating(false)}
            onCreate={async (input) => {
              try {
                const created = await guard(() => createServiceToken(route.id, input));
                setSecret({ token: created.token, name: created.item.name });
                setCreating(false);
                void query.refetch();
                return null;
              } catch (error) {
                return failure(error, "暫時無法建立權杖。");
              }
            }}
          />
        )}
      </OverlaySession>
      <OverlaySession value={open}>
        {(open, control) => (
          <TokenSheet
            control={control}
            token={open}
            onClose={() => setOpen(null)}
            onRotate={async (overlapHours) => {
              const rotated = await guard(() =>
                rotateServiceToken(route.id, open.id, overlapHours),
              );
              setSecret({
                token: rotated.token,
                name: rotated.item.name,
                notice: rotationNotice(rotated.item),
              });
              setOpen(null);
              void query.refetch();
            }}
            onRevokePrevious={() => revokePreviousServiceToken(route.id, open.id)}
            reload={() => {
              setOpen(null);
              void query.refetch();
            }}
            onRevoke={async () => {
              try {
                await revokeServiceToken(route.id, open.id);
                toast.success(`已撤銷「${open.name}」`);
                setOpen(null);
                void query.refetch();
              } catch (error) {
                toast.error(errorMessage(error, "暫時無法撤銷。"));
              }
            }}
          />
        )}
      </OverlaySession>
    </>
  );
}

function NewTokenSheet({
  control,
  onClose,
  onCreate,
}: {
  control: OverlayControl;
  onClose: () => void;
  onCreate: (input: {
    name: string;
    scopes: ("GATEWAY" | "DIRECTORY")[];
    expiresAt: string | null;
    rateLimit: null;
    directoryRateLimit: null;
  }) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["DIRECTORY"]);
  const [lifetime, setLifetime] = useState<(typeof lifetimes)[number]["value"]>("365");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <EditSheet
      {...control}
      onOpenChange={(value) => !value && onClose()}
      title="新增服務權杖"
      submitLabel="建立"
      busy={busy}
      disabled={!name.trim() || scopes.length === 0}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        const message = await onCreate({
          name: name.trim(),
          scopes: scopes as ("GATEWAY" | "DIRECTORY")[],
          expiresAt:
            lifetime === "never"
              ? null
              : new Date(Date.now() + Number(lifetime) * 86_400_000).toISOString(),
          rateLimit: null,
          directoryRateLimit: null,
        });
        setBusy(false);
        if (message) setError(message);
      }}
    >
      <InsetGroup inset label="名稱">
        <FieldRow id="service-token-name" label="名稱">
          <input
            id="service-token-name"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如 正式伺服器"
            className={insetControl}
          />
        </FieldRow>
      </InsetGroup>
      <InsetGroup inset caption="用途" info="讀取使用者：用目錄 API 查詢誰能使用這個應用。">
        <CheckRows
          options={[
            { key: "DIRECTORY", label: scopeLabel.DIRECTORY },
            { key: "GATEWAY", label: scopeLabel.GATEWAY },
          ]}
          value={scopes}
          onChange={setScopes}
        />
      </InsetGroup>
      <InsetGroup inset caption="期限">
        <ChoiceRows
          name="service-token-lifetime"
          value={lifetime}
          onChange={setLifetime}
          options={[...lifetimes]}
        />
      </InsetGroup>
    </EditSheet>
  );
}

function TokenSheet({
  control,
  token,
  onClose,
  onRotate,
  onRevokePrevious,
  reload,
  onRevoke,
}: {
  control: OverlayControl;
  token: AccessToken;
  onClose: () => void;
  onRotate: (overlapHours: number) => Promise<void>;
  onRevokePrevious: () => Promise<void>;
  reload: () => void;
  onRevoke: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  return (
    <>
      <EditSheet {...control} onOpenChange={(value) => !value && onClose()} title={token.name}>
        <InsetGroup inset label="權杖">
          <Row label="開頭" value={<span className="font-mono">{token.prefix}…</span>} />
          <Row label="用途" value={token.scopes.map((scope) => scopeLabel[scope]).join("、")} />
          <Row label="到期" value={token.expiresAt ? formatDate(token.expiresAt) : "永不過期"} />
          <Row
            label="上次使用"
            value={token.lastUsedAt ? formatDate(token.lastUsedAt) : "尚未使用"}
          />
        </InsetGroup>
        <RotationSection
          inset
          key={token.id}
          token={token}
          onRotate={onRotate}
          onRevokePrevious={onRevokePrevious}
          reload={reload}
        />
        <InsetGroup inset label="撤銷">
          <Row
            icon={Trash2}
            label="撤銷"
            destructive
            busy={busy}
            onClick={() => setConfirm(true)}
          />
        </InsetGroup>
      </EditSheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        busy={busy}
        title={`撤銷「${token.name}」？`}
        description="使用它的伺服器會立即失去存取。"
        confirmLabel="撤銷"
        onConfirm={async () => {
          await run(onRevoke);
          setConfirm(false);
        }}
      />
    </>
  );
}

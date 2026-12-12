import { rotationNotice } from "./rotation-model";
import { AppWindow, Check, Copy } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Crumb } from "@/components/breadcrumbs";
import { FieldRow, InsetGroup, insetControl, Row, ToggleRow } from "@/components/inset-group";
import { NavButton, Notice, PageHeader } from "@/components/page-layout";
import { Input } from "@/components/ui/input";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { CheckRows, ChoiceRows } from "@/components/choice-rows";
import { cn } from "@/lib/utils";
import { createToken, type AccessTokenList, type CreatedToken, type TokenScope } from "./client";
import { tokenFailure } from "./token-rows";

const lifetimes = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
  { value: "never", label: "永不過期" },
] as const;
type Lifetime = (typeof lifetimes)[number]["value"];

/**
 * 建立權杖 as two steps: fill in, then review what the token can do before it is created. The
 * flow ends on the one-time secret, and from there on the new token's page.
 */
export function NewTokenView({
  scope,
  data,
  crumbs,
  onCreated,
}: {
  scope: TokenScope;
  data: AccessTokenList;
  crumbs: Crumb[];
  onCreated: (created: CreatedToken) => void;
}) {
  const formId = useId();
  const reauth = useReauth();
  const admin = scope === "admin";
  const [step, setStep] = useState<"form" | "review">("form");
  const [name, setName] = useState("");
  const [routes, setRoutes] = useState<string[]>(
    data.routes.length === 1 ? [data.routes[0]!.id] : [],
  );
  const [lifetime, setLifetime] = useState<Lifetime>("90");
  const [limited, setLimited] = useState(false);
  const [limit, setLimit] = useState("600");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rate = Number(limit);
  const valid = Boolean(
    name.trim() &&
    routes.length &&
    (!limited || (Number.isInteger(rate) && rate >= 1 && rate <= 100_000)),
  );
  const chosen = data.routes.filter((route) => routes.includes(route.id));
  const lifetimeLabel = lifetimes.find((item) => item.value === lifetime)!.label;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy) return;
    if (step === "form") {
      setStep("review");
      return;
    }
    setBusy(true);
    setError("");
    const expiresAt =
      lifetime === "never"
        ? null
        : new Date(Date.now() + Number(lifetime) * 86_400_000).toISOString();
    try {
      const input = { name: name.trim(), routeIds: routes, expiresAt };
      onCreated(
        await reauth(() =>
          createToken(scope, admin ? { ...input, rateLimit: limited ? rate : null } : input),
        ),
      );
    } catch (failed) {
      if (!(failed instanceof ReauthCancelled))
        setError(tokenFailure(failed, "暫時無法建立權杖。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title={step === "review" ? "確認" : admin ? "建立服務權杖" : "建立權杖"}
        navTitle={admin ? "建立服務權杖" : "建立權杖"}
        description={
          step === "review"
            ? "建立後權杖只會顯示一次。"
            : admin
              ? "服務權杖不屬於任何人，給內部服務或排程使用。"
              : "權杖能以你的身分使用選定的應用，只交給你信任的工具。"
        }
        actions={
          <>
            {step === "review" && (
              <NavButton strong={false} disabled={busy} onClick={() => setStep("form")}>
                返回
              </NavButton>
            )}
            <NavButton type="submit" form={formId} busy={busy} disabled={!valid}>
              {step === "form" ? "下一步" : "建立"}
            </NavButton>
          </>
        }
      />
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      <form id={formId} onSubmit={(event) => void submit(event)}>
        {step === "review" ? (
          <>
            <InsetGroup caption="內容">
              <Row label="名稱" value={name.trim()} />
              <Row label="有效期限" value={lifetimeLabel} />
              {admin && <Row label="限流" value={limited ? `每分鐘 ${rate} 次` : "不限"} />}
            </InsetGroup>
            <InsetGroup caption="可以使用的應用">
              {chosen.map((route) => (
                <Row key={route.id} icon={AppWindow} label={route.name} detail={route.hostname} />
              ))}
            </InsetGroup>
          </>
        ) : (
          <>
            <InsetGroup label="名稱">
              <FieldRow id={`${formId}-name`} label="名稱">
                <Input
                  id={`${formId}-name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={80}
                  placeholder={admin ? "每日報表排程" : "筆電上的 Open WebUI"}
                  className={insetControl}
                />
              </FieldRow>
            </InsetGroup>
            <InsetGroup caption="可以使用的應用">
              {data.routes.length ? (
                <CheckRows
                  options={data.routes.map((route) => ({
                    key: route.id,
                    label: route.name,
                    hint: route.hostname,
                  }))}
                  value={routes}
                  onChange={setRoutes}
                />
              ) : (
                <Row label="沒有可以用權杖的應用" disabled />
              )}
            </InsetGroup>
            <InsetGroup
              caption="有效期限"
              footnote={lifetime === "never" ? "永不過期的權杖外洩時只能手動撤銷。" : undefined}
            >
              <ChoiceRows
                name="token-lifetime"
                value={lifetime}
                onChange={setLifetime}
                options={lifetimes.map(({ value, label }) => ({ value, label }))}
              />
            </InsetGroup>
            {admin && (
              <InsetGroup
                caption="限流"
                info="超過上限的請求收到 429，不影響其他權杖與瀏覽器的使用。"
              >
                <ToggleRow label="每分鐘上限" checked={limited} onChange={setLimited} />
                {limited && (
                  <FieldRow id={`${formId}-limit`} label="上限">
                    <span className="flex items-center gap-2">
                      <Input
                        id={`${formId}-limit`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={100_000}
                        value={limit}
                        onChange={(event) => setLimit(event.target.value)}
                        className={insetControl}
                      />
                      <span className="shrink-0 text-[15px] text-muted-foreground">次／分</span>
                    </span>
                  </FieldRow>
                )}
              </InsetGroup>
            )}
          </>
        )}
      </form>
    </>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          toast.error("無法存取剪貼簿，請手動複製。");
        }
      }}
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full hover:bg-muted",
        copied ? "text-success" : "text-muted-foreground",
      )}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
    </button>
  );
}

/** The one-time secret; 完成 opens the new token's page. */
export function CreatedView({
  rotated = false,
  created,
  crumbs,
  done,
}: {
  rotated?: boolean;
  created: CreatedToken;
  crumbs: Crumb[];
  done: () => void;
}) {
  const host = created.item.routes[0]?.hostname ?? "app.apps.example.com";
  const example = `curl https://${host}/ \\\n  -H "Authorization: Bearer ${created.token}"`;
  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title={rotated ? "已輪替權杖" : "權杖已建立"}
        actions={<NavButton onClick={done}>完成</NavButton>}
      />
      <Notice tone="warning" className="mb-6">
        只會顯示這一次，請現在複製保存。
      </Notice>
      <InsetGroup
        caption={created.item.name}
        footnote={rotated ? rotationNotice(created.item) : undefined}
      >
        <li className="flex items-center gap-2 py-1.5 pr-2 pl-4">
          <code className="min-w-0 flex-1 font-mono text-[14px] [overflow-wrap:anywhere] select-all">
            {created.token}
          </code>
          <CopyButton value={created.token} label="複製權杖" />
        </li>
      </InsetGroup>
      <InsetGroup
        caption="用法"
        info="在工具的「API key」欄位貼上權杖；路由設了自訂標頭時，改用那個標頭。"
      >
        <li className="flex items-start gap-2 py-1.5 pr-2 pl-4">
          <pre className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-[12px] leading-relaxed">
            {example}
          </pre>
          <CopyButton value={example.replace("\\\n  ", "")} label="複製範例指令" />
        </li>
      </InsetGroup>
    </>
  );
}

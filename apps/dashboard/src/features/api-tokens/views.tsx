import { RotationSection } from "@/features/access-tokens/rotation";
import { rotationNotice } from "@/features/access-tokens/rotation-model";
import {
  Ban,
  ChevronRight,
  Clock,
  Code,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Route,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import type { Crumb } from "@/components/breadcrumbs";
import { CheckRows, ChoiceRows } from "@/components/choice-rows";
import { DeletionReview } from "@/components/deletion-review";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { NavButton, Notice, PageHeader } from "@/components/page-layout";
import { Chip, type ResourceChip } from "@/components/resource-list";
import { StatusText } from "@/components/status-text";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/features/access-tokens/new-token";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { isPlainClick } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import {
  apiTokenEnded,
  apiTokenErrors,
  apiTokenExpiresSoon,
  createApiToken,
  revokePreviousApiToken,
  revokeApiToken,
  rotateApiToken,
  type ApiScope,
  type ApiToken,
  type ApiTokenList,
  type ApiTokenScope,
  type CreatedApiToken,
} from "./client";

const failure = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.code && apiTokenErrors[error.code]
    ? apiTokenErrors[error.code]!
    : errorMessage(error, fallback);
const date = (value: string) => new Date(value).toLocaleDateString();

type ScopeInfo = ApiTokenList["scopes"][number];
const isRead = (scope: ApiScope) => scope.endsWith(":read");
const scopeLabel = (list: ScopeInfo[], scope: ApiScope) =>
  list.find((item) => item.scope === scope)?.label ?? scope;

function chips(token: ApiToken, admin: boolean): ResourceChip[] {
  const soon = apiTokenExpiresSoon(token);
  return [
    ...(token.revokedAt
      ? [{ label: "已撤銷" }]
      : apiTokenEnded(token)
        ? [{ label: "已過期" }]
        : []),
    ...(soon === null ? [] : [{ label: `${soon} 天內到期`, tone: "warn" as const }]),
    ...(admin ? [{ label: token.owner.displayName, tone: "info" as const }] : []),
  ];
}

/** A frameless list row, like a route access token's: name and chips, prefix and its scopes. */
export function ApiTokenRow({
  token,
  list,
  admin,
  href,
  onOpen,
  index,
  appear,
}: {
  token: ApiToken;
  list: ScopeInfo[];
  admin: boolean;
  href: string;
  onOpen: () => void;
  index: number;
  /** Rise in on the first load only; filters show rows at once. */
  appear: boolean;
}) {
  const reduced = useReducedMotion();
  const muted = apiTokenEnded(token);
  return (
    <m.li
      initial={reduced || !appear ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index, 8) * 0.035, ease: [0.22, 1, 0.36, 1] }}
    >
      <a
        href={href}
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          onOpen();
        }}
        className="group flex min-h-16 items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-2xl sm:px-3"
      >
        <span
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-2xl bg-muted",
            muted ? "text-muted-foreground" : "text-foreground/80",
          )}
        >
          <Code className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span
              className={cn("text-[15px] font-medium break-all", muted && "text-muted-foreground")}
            >
              {token.name}
            </span>
            {chips(token, admin).map((chip) => (
              <Chip key={chip.label} {...chip} />
            ))}
          </span>
          <span className="mt-0.5 block text-[13px] [overflow-wrap:anywhere] text-muted-foreground">
            <span className="font-mono">{token.prefix}…</span>
            {` · ${token.scopes.map((scope) => scopeLabel(list, scope)).join("、")}`}
          </span>
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden
        />
      </a>
    </m.li>
  );
}

/** 新增: which kind of token. A route access token needs an app that takes tokens. */
export function ChooseKindView({
  crumbs,
  canRoute,
  apiHref,
  routeHref,
  onApi,
  onRoute,
}: {
  crumbs: Crumb[];
  canRoute: boolean;
  apiHref: string;
  routeHref: string;
  onApi: () => void;
  onRoute: () => void;
}) {
  return (
    <>
      <PageHeader breadcrumbs={crumbs} title="新增權杖" />
      <InsetGroup
        caption="要給什麼用？"
        info="API 權杖以你的身分呼叫 Keyway API（帳號、應用、通知、公告）。路由存取權杖讓程式通過應用的登入保護，呼叫那個應用本身。"
        footnote={canRoute ? undefined : "目前沒有應用開放路由存取權杖。"}
      >
        <Row
          icon={Code}
          label="API 權杖"
          detail="讓腳本使用 Keyway API"
          href={apiHref}
          onNavigate={onApi}
        />
        {canRoute ? (
          <Row
            icon={Route}
            label="路由存取權杖"
            detail="讓程式通過應用的登入保護"
            href={routeHref}
            onNavigate={onRoute}
          />
        ) : (
          <Row icon={Route} label="路由存取權杖" detail="讓程式通過應用的登入保護" disabled />
        )}
      </InsetGroup>
    </>
  );
}

const lifetimes = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "180", label: "180 天" },
  { value: "365", label: "1 年" },
] as const;
type Lifetime = (typeof lifetimes)[number]["value"];

/** 新 API 權杖: name, scopes and lifetime, then a review, then 確認是你本人. */
export function NewApiTokenView({
  list,
  crumbs,
  onCreated,
}: {
  list: ApiTokenList;
  crumbs: Crumb[];
  onCreated: (created: CreatedApiToken) => void;
}) {
  const formId = useId();
  const reauth = useReauth();
  const [step, setStep] = useState<"form" | "review">("form");
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [lifetime, setLifetime] = useState<Lifetime>("90");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = Boolean(name.trim() && scopes.length);
  const reads = list.scopes.filter((item) => isRead(item.scope));
  const writes = list.scopes.filter((item) => !isRead(item.scope));
  const chosen = list.scopes.filter((item) => scopes.includes(item.scope));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy) return;
    if (step === "form") {
      setStep("review");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onCreated(
        await reauth(() =>
          createApiToken({
            name: name.trim(),
            scopes: chosen.map((item) => item.scope),
            expiresInDays: Number(lifetime),
          }),
        ),
      );
    } catch (failed) {
      if (!(failed instanceof ReauthCancelled)) setError(failure(failed, "暫時無法建立權杖。"));
    } finally {
      setBusy(false);
    }
  }

  const options = (group: ScopeInfo[]) =>
    group.map((item) => ({ key: item.scope, label: item.label, hint: item.detail }));
  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title={step === "review" ? "確認" : "新 API 權杖"}
        navTitle="API 權杖"
        description={
          step === "review"
            ? "建立後權杖只會顯示一次。"
            : "以你的身分呼叫 Keyway API，只能做勾選的事，沒有管理員權限。"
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
              <Row
                label="有效期限"
                value={lifetimes.find((item) => item.value === lifetime)!.label}
              />
            </InsetGroup>
            <InsetGroup caption="可以做的事">
              {chosen.map((item) => (
                <Row key={item.scope} icon={ShieldCheck} label={item.label} detail={item.detail} />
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
                  placeholder="每日報表腳本"
                  className={insetControl}
                />
              </FieldRow>
            </InsetGroup>
            <InsetGroup
              caption="讀取"
              info={`對應 API 文件裡的 scope：${reads.map((item) => item.scope).join("、")}。`}
            >
              <CheckRows options={options(reads)} value={scopes} onChange={setScopes} />
            </InsetGroup>
            <InsetGroup
              caption="變更"
              info={`對應 API 文件裡的 scope：${writes.map((item) => item.scope).join("、")}。`}
            >
              <CheckRows options={options(writes)} value={scopes} onChange={setScopes} />
            </InsetGroup>
            <InsetGroup caption="有效期限" footnote="到期前 7 天會通知你。">
              <ChoiceRows
                name="api-token-lifetime"
                value={lifetime}
                onChange={setLifetime}
                options={lifetimes.map(({ value, label }) => ({ value, label }))}
              />
            </InsetGroup>
          </>
        )}
      </form>
    </>
  );
}

/** The one-time secret (after creating or rotating); 完成 opens the token's page. */
export function CreatedApiTokenView({
  created,
  crumbs,
  rotated,
  done,
}: {
  created: CreatedApiToken;
  crumbs: Crumb[];
  rotated: boolean;
  done: () => void;
}) {
  const example = `curl ${window.location.origin}/api/v1/me \\\n  -H "Authorization: Bearer ${created.token}"`;
  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title={rotated ? "已換新權杖" : "權杖已建立"}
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
        info={
          <>
            放在 <code>Authorization: Bearer</code> 標頭。每個操作需要的 scope 寫在{" "}
            <a href="/api/docs" className="underline">
              API 文件
            </a>
            。
          </>
        }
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

/** One API token: what it may do, its use, and 換新權杖 / 撤銷. Administrators may only revoke. */
export function ApiTokenView({
  scope,
  token,
  list,
  crumbs,
  onRotated,
  onRevoked,
  reload,
}: {
  scope: ApiTokenScope;
  token: ApiToken;
  list: ScopeInfo[];
  crumbs: Crumb[];
  onRotated: (created: CreatedApiToken) => void;
  onRevoked: () => void;
  reload: () => void;
}) {
  const reauth = useReauth();
  const [revoking, setRevoking] = useState(false);
  const admin = scope === "admin";
  const active = !apiTokenEnded(token);
  const soon = apiTokenExpiresSoon(token);

  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title={token.name}
        // In use is the normal state: no pill; only revoked or expired says so.
        status={
          active ? undefined : (
            <StatusText label={token.revokedAt ? "已撤銷" : "已過期"} tone="quiet" />
          )
        }
        resourceId={{ value: token.prefix, label: "權杖前綴" }}
      />
      {admin && (
        <InsetGroup caption="擁有者">
          <Row
            icon={UserRound}
            label={token.owner.displayName}
            detail={`@${token.owner.username}`}
          />
        </InsetGroup>
      )}
      <InsetGroup
        caption="可以做的事"
        info="API 權杖永遠沒有管理員權限，也不能做需要「確認是你本人」的事。"
      >
        {token.scopes.map((item) => (
          <Row
            key={item}
            icon={ShieldCheck}
            label={scopeLabel(list, item)}
            detail={list.find((entry) => entry.scope === item)?.detail}
          />
        ))}
      </InsetGroup>
      <InsetGroup caption="使用">
        <Row icon={Plus} label="建立" value={date(token.createdAt)} />
        <Row
          icon={KeyRound}
          label="最後使用"
          value={token.lastUsedAt ? formatShortDate(token.lastUsedAt) : "從未使用"}
        />
        {token.lastUsedFrom && (
          <Row
            icon={Globe}
            label="來源"
            value={<span className="font-mono">{token.lastUsedFrom}</span>}
          />
        )}
        <Row
          icon={token.revokedAt ? Ban : Clock}
          label={token.revokedAt ? "撤銷" : "到期"}
          value={
            token.revokedAt
              ? date(token.revokedAt)
              : soon === null
                ? date(token.expiresAt)
                : `${soon} 天後`
          }
          tone={soon === null ? "default" : "warn"}
        />
        {token.rotatedAt && <Row icon={RefreshCw} label="上次換新" value={date(token.rotatedAt)} />}
      </InsetGroup>
      {active && !admin && (
        <RotationSection
          key={token.id}
          token={token}
          onRotate={async (hours) => {
            const created = await reauth(() => rotateApiToken(token.id, hours));
            reload();
            onRotated(created);
          }}
          onRevokePrevious={() => revokePreviousApiToken(token.id)}
          reload={reload}
        />
      )}
      {active && (
        <InsetGroup label="權杖操作">
          <Row icon={Ban} label="撤銷權杖" destructive onClick={() => setRevoking(true)} />
        </InsetGroup>
      )}
      <DeletionReview
        open={revoking}
        onOpenChange={setRevoking}
        title={`撤銷「${token.name}」？`}
        verb="撤銷"
        removedHeading="立即失效"
        removed={["這個權杖", "用它呼叫 Keyway API 的腳本"]}
        kept={[admin ? `${token.owner.displayName} 的登入與其他權杖` : "你的登入與其他權杖"]}
        hold
        summary="撤銷後無法復原，需要時再建立新的權杖。"
        confirmLabel="撤銷權杖"
        onDelete={async () => {
          try {
            await revokeApiToken(scope, token.id);
            toast.success("已撤銷");
            reload();
            onRevoked();
            return true;
          } catch (failed) {
            toast.error(failure(failed, "暫時無法撤銷。"));
            return false;
          }
        }}
      />
    </>
  );
}

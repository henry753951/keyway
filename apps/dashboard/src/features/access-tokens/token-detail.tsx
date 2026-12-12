import { RotationSection } from "./rotation";
import { rotatable } from "./rotation-model";
import { useReauth } from "@/features/account/reauth/reauth-context";
import { Activity, AppWindow, Ban, Bot, Clock, Gauge, KeyRound, LayoutList } from "lucide-react";
import { Hash, Plus, UserRound } from "lucide-react";
import { formatShortDate } from "@/lib/format-date";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Crumb } from "@/components/breadcrumbs";
import { DeletionReview } from "@/components/deletion-review";
import { FieldRow, InsetGroup, insetControl, Row, ToggleRow } from "@/components/inset-group";
import { PageHeader } from "@/components/page-layout";
import { SectionLayout, withIcons } from "@/components/section-layout";
import { StatusText } from "@/components/status-text";
import { Input } from "@/components/ui/input";
import {
  expired,
  idle,
  revokeToken,
  rotateToken,
  revokePreviousToken,
  type CreatedToken,
  setTokenLimit,
  type AccessToken,
  type TokenScope,
} from "./client";
import { expiresSoon, tokenFailure } from "./token-rows";

export type TokenPage = "overview" | "activity";

const date = (value: string) => new Date(value).toLocaleDateString();
const dateTime = (value: string) => new Date(value).toLocaleString();

/**
 * One token: its header and 概覽 · 活動 tabs stay mounted while only the tab's content changes.
 * Revoking reviews what stops working, then asks to press and hold.
 */
export function TokenView({
  scope,
  token,
  page,
  crumbs,
  pageHref,
  onPage,
  onRotated,
  onRevoked,
  reload,
}: {
  scope: TokenScope;
  token: AccessToken;
  page: TokenPage;
  crumbs: Crumb[];
  pageHref: (page: TokenPage) => string;
  onPage: (page: TokenPage) => void;
  onRotated: (result: CreatedToken) => void;
  onRevoked: () => void;
  reload: () => void;
}) {
  const [revoking, setRevoking] = useState(false);
  const active = !token.revokedAt && !expired(token);
  return (
    <>
      <SectionLayout
        label="權杖頁面"
        value={page}
        onSelect={onPage}
        pages={withIcons(
          [
            { value: "overview", label: "概覽", href: pageHref("overview") },
            { value: "activity", label: "活動", href: pageHref("activity") },
          ],
          { overview: LayoutList, activity: Activity },
          LayoutList,
        )}
        title={token.name}
        crumbs={crumbs}
        root="overview"
        phoneRoot="list+content"
        header={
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
        }
      >
        {page === "overview" ? (
          <TokenOverview
            scope={scope}
            token={token}
            active={active}
            reload={reload}
            onRotated={onRotated}
            onRevoke={() => setRevoking(true)}
          />
        ) : (
          <TokenActivity token={token} />
        )}
        <DeletionReview
          open={revoking}
          onOpenChange={setRevoking}
          title={`撤銷「${token.name}」？`}
          verb="撤銷"
          removedHeading="約一秒內失效"
          removed={[
            "這個權杖",
            ...token.routes.map((route) => `用它呼叫 ${route.name}（${route.hostname}）的工具`),
          ]}
          kept={["你的登入與其他權杖", "應用裡已經建立的資料"]}
          hold
          summary="撤銷後無法復原，需要時再建立新的權杖。"
          confirmLabel="撤銷權杖"
          onDelete={async () => {
            try {
              await revokeToken(scope, token.id);
              toast.success("已撤銷，約一秒內在閘道失效");
              reload();
              onRevoked();
              return true;
            } catch (failed) {
              toast.error(tokenFailure(failed, "暫時無法撤銷。"));
              return false;
            }
          }}
        />
      </SectionLayout>
    </>
  );
}

function TokenOverview({
  scope,
  token,
  active,
  reload,
  onRotated,
  onRevoke,
}: {
  scope: TokenScope;
  token: AccessToken;
  active: boolean;
  reload: () => void;
  onRotated: (result: CreatedToken) => void;
  onRevoke: () => void;
}) {
  const reauth = useReauth();
  const admin = scope === "admin";
  const soon = expiresSoon(token);
  const unused = idle(token);
  return (
    <>
      {admin && (
        <InsetGroup caption="身分">
          <Row
            icon={token.owner ? UserRound : Bot}
            label={token.owner ? token.owner.displayName : "服務權杖"}
            detail={token.owner ? `@${token.owner.username}` : undefined}
          />
        </InsetGroup>
      )}
      <InsetGroup caption="使用" footnote={unused ? "90 天以上沒有使用，可以撤銷。" : undefined}>
        <Row icon={Plus} label="建立" value={date(token.createdAt)} />
        <Row
          icon={KeyRound}
          label="最後使用"
          value={token.lastUsedAt ? formatShortDate(token.lastUsedAt) : "從未使用"}
          tone={unused ? "warn" : "default"}
        />
        <Row icon={Hash} label="呼叫次數" value={token.useCount.toLocaleString()} />
        <Row
          icon={token.revokedAt ? Ban : Clock}
          label={token.revokedAt ? "撤銷" : "到期"}
          value={
            token.revokedAt
              ? date(token.revokedAt)
              : token.expiresAt
                ? soon === null
                  ? date(token.expiresAt)
                  : `${soon} 天後`
                : "永不過期"
          }
          tone={soon === null ? "default" : "warn"}
        />
      </InsetGroup>
      <InsetGroup caption="可呼叫的應用">
        {token.routes.length ? (
          token.routes.map((route) => (
            <Row key={route.id} icon={AppWindow} label={route.name} detail={route.hostname} />
          ))
        ) : (
          <Row label="沒有" disabled />
        )}
      </InsetGroup>
      {active && rotatable(scope, token.kind) && (
        <RotationSection
          key={token.id}
          token={token}
          onRotate={async (hours) => {
            const created = await reauth(() => rotateToken(scope, token.id, hours));
            reload();
            onRotated(created);
          }}
          onRevokePrevious={() => revokePreviousToken(scope, token.id)}
          reload={reload}
        />
      )}
      {admin && active && <RateLimit token={token} reload={reload} />}
      {active && (
        <InsetGroup label="撤銷權杖">
          <Row icon={Ban} label="撤銷權杖" destructive onClick={onRevoke} />
        </InsetGroup>
      )}
    </>
  );
}

function RateLimit({ token, reload }: { token: AccessToken; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [limited, setLimited] = useState(token.rateLimit !== null);
  const [limit, setLimit] = useState(String(token.rateLimit ?? 600));
  const rate = limited ? Number(limit) : null;
  const valid = rate === null || (Number.isInteger(rate) && rate >= 1 && rate <= 100_000);
  const changed = rate !== token.rateLimit;
  async function save(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!valid || !changed || busy) return;
    setBusy(true);
    try {
      await setTokenLimit(token.id, rate);
      toast.success("限流已更新");
      reload();
    } catch (failed) {
      toast.error(tokenFailure(failed, "暫時無法更新限流，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void save(event)}>
      <InsetGroup
        caption="限流"
        info="超過上限的請求收到 429，不影響其他權杖與瀏覽器的使用。"
        action={
          changed ? (
            <button
              type="submit"
              disabled={!valid || busy}
              className="rounded-full px-2 py-1 font-semibold text-link hover:bg-muted disabled:text-muted-foreground"
            >
              儲存
            </button>
          ) : undefined
        }
        footnote={valid ? undefined : "請輸入 1 到 100,000 之間的整數。"}
      >
        <ToggleRow icon={Gauge} label="每分鐘上限" checked={limited} onChange={setLimited} />
        {limited && (
          <FieldRow id="token-limit" label="上限">
            <span className="flex items-center gap-2">
              <Input
                id="token-limit"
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
    </form>
  );
}

type Moment = { at: string; icon: typeof Plus; title: string; detail?: string; future?: boolean };

/** The token's own record as a timeline, newest first: created, last used, expiry or revoked. */
export function tokenMoments(token: AccessToken, now = Date.now()): Moment[] {
  const moments: Moment[] = [{ at: token.createdAt, icon: Plus, title: "建立" }];
  if (token.lastUsedAt)
    moments.push({
      at: token.lastUsedAt,
      icon: KeyRound,
      title: "最後一次呼叫",
      detail: `累計 ${token.useCount.toLocaleString()} 次`,
    });
  if (token.revokedAt) moments.push({ at: token.revokedAt, icon: Ban, title: "撤銷" });
  else if (token.expiresAt) {
    const future = Date.parse(token.expiresAt) > now;
    moments.push({ at: token.expiresAt, icon: Clock, title: future ? "將到期" : "到期", future });
  }
  return moments.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function TokenActivity({ token }: { token: AccessToken }) {
  return (
    <InsetGroup label="權杖活動" footnote="只記錄權杖本身；每次呼叫的明細不保存。">
      {tokenMoments(token).map((moment) => (
        <Row
          key={`${moment.title}-${moment.at}`}
          icon={moment.icon}
          label={moment.title}
          disabled={moment.future}
          detail={
            <>
              <time dateTime={moment.at}>{dateTime(moment.at)}</time>
              {moment.detail && ` · ${moment.detail}`}
            </>
          }
        />
      ))}
    </InsetGroup>
  );
}

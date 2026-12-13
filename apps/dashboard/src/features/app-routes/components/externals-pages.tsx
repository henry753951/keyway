import { tourSucceeded, cancelTour } from "@/features/tours/store";
import { tourAnchors } from "@/features/tours/catalog";
import { OverlaySession, type OverlayControl } from "@/ui/overlay-session";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AtSign,
  Ban,
  CalendarClock,
  Inbox,
  ListChecks,
  LogIn,
  LogOut,
  Plus,
  RotateCcw,
  Trash2,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { ChoiceRows } from "@/ui/choice-rows";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { EditSheet } from "@/ui/edit-sheet";
import { InitialAvatar } from "@/ui/initial-avatar";
import {
  ActionRow,
  FieldRow,
  insetControl,
  NavigationRow,
  ProfileRow,
  RowButton,
  Section,
  ToggleRow,
  ValueRow,
} from "@/ui/list";
import { ListToolbar } from "@/ui/list-toolbar";

import { formatShortDate } from "@/ui/lib/format";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/ui/lib/utils";
import type { AppRoute, AppRoutesOverview } from "../client";
import {
  addGuests,
  addPattern,
  decideRequest,
  externalErrors,
  guestAction,
  loadExternals,
  loadGuests,
  loadRequests,
  removePattern,
  saveExternalSettings,
  updateGuest,
  type ExternalSettings,
  type GuestFilter,
  type RouteExternals,
  type RouteGuest,
} from "../externals-client";
import { useGatewaySync } from "../lib/route-saves";
import { usePolicySave } from "./access-pages";
import { SaveFeedback } from "./save-feedback";
import { PageState } from "@/ui/loading";
import { ListSkeleton, RowSkeleton } from "@/ui/skeleton";
import { ValueText } from "@/ui/value-text";

type PageProps = { data: AppRoutesOverview; route: AppRoute; reload: () => void };
type Sub = "patterns" | "guests" | "requests" | "sign-in";

const failure = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.code && externalErrors[error.code]
    ? externalErrors[error.code]!
    : errorMessage(error, fallback);
const DAY = 86_400;
/** A day without the time: 2027/2/2. */
const dayText = (value: string) =>
  new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "numeric", day: "numeric" }).format(
    new Date(value),
  );
const daysText = (seconds: number) =>
  seconds === 0 ? "只在這次" : `${Math.round(seconds / DAY)} 天`;
const sourceText: Record<RouteGuest["source"], string> = {
  LIST: "名單",
  PATTERN: "符合規則",
  REQUEST: "申請核准",
  INVITE: "邀請",
};
const statusText: Record<RouteGuest["status"], string> = {
  active: "有效",
  expired: "已到期",
  revoked: "已撤銷",
};
/** Grant lifetimes offered when adding, inviting or approving. */
const lifetimes = [
  { value: "never", label: "不限" },
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
] as const;
type Lifetime = (typeof lifetimes)[number]["value"];
const expiryOf = (lifetime: Lifetime) =>
  lifetime === "never" ? null : new Date(Date.now() + Number(lifetime) * DAY * 1000).toISOString();

/** A list's state inside its group: placeholder rows, the rows, or a failed read with a retry. */
function GroupState<T>({
  query,
  children,
}: {
  query: { data: T | undefined; isError: boolean; refetch: () => unknown };
  children: (data: T) => ReactNode;
}) {
  return (
    <PageState
      status={query.data !== undefined ? "ready" : query.isError ? "error" : "loading"}
      message="目前無法讀取。"
      onRetry={() => void query.refetch()}
      skeleton={[0, 1].map((index) => (
        <RowSkeleton key={index} index={index} leading="avatar" detail />
      ))}
    >
      {query.data !== undefined && children(query.data)}
    </PageState>
  );
}

function useExternals(routeId: string) {
  return useQuery({
    queryKey: ["route-externals", routeId],
    queryFn: ({ signal }) => loadExternals(routeId, signal),
  });
}

/** 外部人員: whether people outside the organization may sign in, and their four pages. */
export function ExternalsPage({
  data,
  route,
  reload,
  hrefOf,
  go,
}: PageProps & { hrefOf: (page: Sub) => string; go: (page: Sub) => void }) {
  const sync = useGatewaySync(data.sync);
  const { busy, save, dialog } = usePolicySave({ route, reload });
  const policy = route.accessPolicy;
  const externals = useExternals(route.id);
  const on = policy.externals.enabled;
  const unavailable =
    externals.error instanceof ApiError && externals.error.code === "guests_not_configured";
  const blocked = !on && !externals.isSuccess;
  const lastAudience = policy.mode === "SIGN_IN" && !policy.members.enabled;
  const link = (page: Sub) => ({ href: hrefOf(page), onNavigate: () => go(page) });
  const counts = externals.data?.counts;
  const patterns = externals.data?.patterns ?? [];
  const empty =
    externals.data && !patterns.some((row) => row.effect === "ALLOW") && !counts?.guests;
  return (
    <>
      <SaveFeedback route={route} sync={sync} className="-mt-2 mb-3" />
      <Section
        label="外部人員"
        tour={tourAnchors.externalSettings}
        footer={
          unavailable
            ? externalErrors.guests_not_configured
            : on && lastAudience
              ? "需要登入時，至少要有一種人能登入。"
              : undefined
        }
      >
        <ToggleRow
          icon={LogIn}
          label="外部人員可以登入"
          detail="用 email 收驗證碼"
          checked={on}
          busy={busy}
          disabled={blocked || (on && lastAudience)}
          onChange={(enabled) => save({ accessPolicy: { ...policy, externals: { enabled } } })}
        />
      </Section>
      {externals.isError && !unavailable && (
        <Section label="讀取外部人員">
          <ActionRow label="無法載入，請重試" onClick={() => void externals.refetch()} />
        </Section>
      )}
      {on && !unavailable && (
        <Section
          caption="誰可以登入"
          info="名單或規則允許的人可以用信箱驗證碼或登入連結登入。成員信箱請使用原帳號登入。"
          footer={empty ? "名單和規則都是空的，目前沒有外部人員能登入。" : undefined}
        >
          <NavigationRow
            icon={AtSign}
            title="可以登入的信箱"
            value={externals.data ? `${patterns.length} 條規則` : undefined}
            {...link("patterns")}
          />
          <NavigationRow
            icon={UsersRound}
            title="訪客名單"
            value={counts ? `${counts.guests} 位` : undefined}
            {...link("guests")}
            tour={tourAnchors.guestList}
          />
          <NavigationRow
            icon={Inbox}
            title="申請"
            value={
              externals.data
                ? externals.data.settings.requestAccess
                  ? counts?.pending
                    ? `待審 ${counts.pending}`
                    : "開啟"
                  : "關閉"
                : undefined
            }
            tone={counts?.pending ? "warn" : "default"}
            {...link("requests")}
          />
          <NavigationRow
            icon={CalendarClock}
            title="登入頁與期限"
            value={
              externals.data
                ? `最長 ${daysText(externals.data.settings.maxSessionSeconds)}`
                : undefined
            }
            {...link("sign-in")}
          />
        </Section>
      )}
      {dialog}
    </>
  );
}

/** 可以登入的信箱: allow and deny rules (an address, a domain, or any subdomain). */
export function PatternsPage({ route }: PageProps) {
  const externals = useExternals(route.id);
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const set = (next: RouteExternals) => client.setQueryData(["route-externals", route.id], next);
  // Both returns are one PageState, so a placeholder that appeared keeps its minimum and fades.
  const patternsSkeleton = <ListSkeleton variant="plain" caption groups={2} rows={2} />;
  if (!externals.data)
    return (
      <PageState
        status={externals.isError ? "error" : "loading"}
        onRetry={() => void externals.refetch()}
        skeleton={patternsSkeleton}
      />
    );
  const group = (effect: "ALLOW" | "DENY") =>
    externals.data.patterns.filter((row) => row.effect === effect);
  const rows = (effect: "ALLOW" | "DENY") =>
    group(effect).map((row) => (
      <ValueRow
        key={row.id}
        label={
          <ValueText truncate="middle" mono>
            {row.pattern}
          </ValueText>
        }
        detail={row.broad ? "包含很多單位" : (row.note ?? undefined)}
        tone={row.broad ? "warn" : "default"}
        trailing={
          <RowButton
            destructive
            busy={busy === row.id}
            label={`移除 ${row.pattern}`}
            onClick={async () => {
              setBusy(row.id);
              try {
                set(await removePattern(route.id, row.id));
              } catch (error) {
                toast.error(failure(error, "暫時無法移除。"));
              } finally {
                setBusy(null);
              }
            }}
          >
            移除
          </RowButton>
        }
      />
    ));
  return (
    <PageState status="ready" skeleton={patternsSkeleton}>
      <Section
        caption="允許"
        info="符合的人登入後自動加入訪客名單；移除規則時，靠它進來的人立即失去存取。"
        footer={group("ALLOW").length ? undefined : "沒有規則：只有名單上的人能登入。"}
      >
        {rows("ALLOW")}
        <ActionRow icon={Plus} label="新增規則" onClick={() => setAdding(true)} />
      </Section>
      {group("DENY").length > 0 && (
        <Section
          caption="排除"
          info="排除優先於允許規則，靠規則進來的人立即失去存取；邀請或手動加入的人不受影響。"
        >
          {rows("DENY")}
        </Section>
      )}
      <OverlaySession value={adding ? true : null}>
        {(_, control) => (
          <PatternSheet
            control={control}
            onClose={() => setAdding(false)}
            onAdd={async (input) => {
              try {
                set(await addPattern(route.id, input));
                setAdding(false);
                return null;
              } catch (error) {
                return failure(error, "暫時無法新增。");
              }
            }}
          />
        )}
      </OverlaySession>
    </PageState>
  );
}

function PatternSheet({
  control,
  onClose,
  onAdd,
}: {
  control: OverlayControl;
  onClose: () => void;
  onAdd: (input: { effect: "ALLOW" | "DENY"; pattern: string }) => Promise<string | null>;
}) {
  const [effect, setEffect] = useState<"ALLOW" | "DENY">("ALLOW");
  const [pattern, setPattern] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const broad = pattern.trim().startsWith("*@*.");
  async function add() {
    setBusy(true);
    const message = await onAdd({ effect, pattern: pattern.trim() });
    setBusy(false);
    setConfirm(false);
    if (message) setError(message);
  }
  return (
    <>
      <EditSheet
        {...control}
        onOpenChange={(open) => !open && onClose()}
        title="新增規則"
        submitLabel="新增"
        busy={busy}
        disabled={!pattern.trim()}
        error={error}
        onSubmit={() => (effect === "ALLOW" ? setConfirm(true) : void add())}
      >
        <Section label="規則">
          <ChoiceRows
            name="pattern-effect"
            value={effect}
            onChange={setEffect}
            options={[
              { value: "ALLOW", label: "允許" },
              { value: "DENY", label: "排除" },
            ]}
          />
        </Section>
        <Section
          label="信箱"
          footer={
            broad ? (
              <span className="text-warning">會包含很多學校或單位的信箱。</span>
            ) : (
              "例如 *@example.org、*@*.example.org 或一個 email。"
            )
          }
        >
          <FieldRow id="pattern-text" label="信箱">
            <input
              id="pattern-text"
              value={pattern}
              onChange={(event) => {
                setPattern(event.target.value);
                setError("");
              }}
              placeholder="*@example.org"
              spellCheck={false}
              autoCapitalize="off"
              className={cn(insetControl, "font-mono")}
            />
          </FieldRow>
        </Section>
      </EditSheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        busy={busy}
        title={`允許 ${pattern.trim()}？`}
        description="符合的人收到驗證碼後就能登入，立即生效。"
        confirmLabel="允許"
        onConfirm={add}
      />
    </>
  );
}

/** 訪客名單: everyone admitted, filterable; add or invite people. */
export function GuestsPage({
  route,
  hrefOf,
  go,
}: PageProps & { hrefOf: (grantId: string) => string; go: (grantId: string) => void }) {
  const [filter, setFilter] = useState<GuestFilter>("all");
  const [adding, setAdding] = useState(false);
  const guests = useQuery({
    queryKey: ["route-guests", route.id, filter],
    queryFn: ({ signal }) => loadGuests(route.id, filter, signal),
  });
  return (
    <>
      <ListToolbar
        filters={[
          {
            label: "狀態",
            value: filter,
            onChange: (value) => setFilter(value as GuestFilter),
            options: [
              { value: "all", label: "全部" },
              { value: "active", label: "有效" },
              { value: "expiring", label: "快到期" },
              { value: "expired", label: "已到期" },
              { value: "revoked", label: "已撤銷" },
            ],
          },
        ]}
      />
      <Section label="訪客" footer={guests.data?.length === 0 ? "沒有符合的訪客。" : undefined}>
        <ActionRow
          icon={UserRoundPlus}
          label="新增或邀請"
          tour={tourAnchors.addGuest}
          onClick={() => setAdding(true)}
        />
        <GroupState query={guests}>
          {(list) =>
            list.map((guest) => (
              <ProfileRow
                key={guest.id}
                avatar={
                  <InitialAvatar name={guest.name ?? guest.email} className="size-8 text-xs" />
                }
                name={
                  guest.name ?? (
                    <ValueText truncate="middle" reveal={false}>
                      {guest.email}
                    </ValueText>
                  )
                }
                subtitle={[
                  guest.name ? guest.email : sourceText[guest.source],
                  guest.status !== "active"
                    ? statusText[guest.status]
                    : guest.expiresAt
                      ? `到 ${dayText(guest.expiresAt)}`
                      : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                muted={guest.status === "revoked"}
                chevron
                href={hrefOf(guest.id)}
                onNavigate={() => go(guest.id)}
              />
            ))
          }
        </GroupState>
      </Section>
      <OverlaySession value={adding ? true : null}>
        {(_, control) => (
          <AddGuestsSheet
            control={control}
            onClose={() => {
              cancelTour("guest.invite");
              setAdding(false);
            }}
            onAdd={async (input) => {
              try {
                const result = await addGuests(route.id, input);
                if (result.added.length) tourSucceeded("guest.invite");
                else cancelTour("guest.invite");
                const parts = [
                  result.added.length ? `已新增 ${result.added.length} 位` : null,
                  result.existing.length ? `${result.existing.length} 位已在名單` : null,
                  result.members.length ? `${result.members.length} 位是成員` : null,
                  result.invalid.length ? `${result.invalid.length} 個無效` : null,
                ].filter(Boolean);
                toast.success(parts.join("，") || "沒有新的訪客");
                setAdding(false);
                void guests.refetch();
                return null;
              } catch (error) {
                return failure(error, "暫時無法新增。");
              }
            }}
          />
        )}
      </OverlaySession>
    </>
  );
}

function AddGuestsSheet({
  control,
  onClose,
  onAdd,
}: {
  control: OverlayControl;
  onClose: () => void;
  onAdd: (input: {
    emails: string[];
    expiresAt: string | null;
    notify: boolean;
  }) => Promise<string | null>;
}) {
  const [text, setText] = useState("");
  const [lifetime, setLifetime] = useState<Lifetime>("never");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const emails = text
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  return (
    <EditSheet
      {...control}
      tour={tourAnchors.guestSheet}
      onOpenChange={(open) => !open && onClose()}
      title="新增或邀請"
      submitLabel={notify ? "邀請" : "新增"}
      busy={busy}
      disabled={emails.length === 0}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        const message = await onAdd({ emails, expiresAt: expiryOf(lifetime), notify });
        setBusy(false);
        if (message) setError(message);
      }}
    >
      <Section label="email" footer="一行一個，或用逗號分開；最多 500 個。">
        <FieldRow id="guest-emails" label="email" stacked>
          <textarea
            id="guest-emails"
            value={text}
            rows={4}
            onChange={(event) => setText(event.target.value)}
            placeholder={"name@example.com\nother@example.org"}
            spellCheck={false}
            autoCapitalize="off"
            className={cn(insetControl, "resize-none py-2 font-mono text-[14px]")}
          />
        </FieldRow>
      </Section>
      <Section caption="期限">
        <ChoiceRows
          name="guest-lifetime"
          value={lifetime}
          onChange={setLifetime}
          options={[...lifetimes]}
        />
      </Section>
      <Section label="邀請信">
        <ToggleRow label="寄邀請信" detail="附上應用網址" checked={notify} onChange={setNotify} />
      </Section>
    </EditSheet>
  );
}

/** One guest: when they last signed in, their end date, and sign out, revoke or remove. */
export function GuestPage({
  route,
  grantId,
  back,
}: PageProps & { grantId: string; back: () => void }) {
  const guests = useQuery({
    queryKey: ["route-guests", route.id, "all"],
    queryFn: ({ signal }) => loadGuests(route.id, "all", signal),
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"revoke" | "delete" | null>(null);
  const [expiry, setExpiry] = useState(false);
  const guest = guests.data?.find((item) => item.id === grantId);
  const guestSkeleton = <ListSkeleton variant="value" groups={2} rows={3} />;
  if (!guest)
    return guests.data ? (
      <Section label="訪客">
        <ValueRow label="這位訪客已不在名單上" muted />
      </Section>
    ) : (
      <PageState
        status={guests.isError ? "error" : "loading"}
        onRetry={() => void guests.refetch()}
        skeleton={guestSkeleton}
      />
    );
  async function act(action: "revoke" | "restore" | "sessions/revoke" | "delete", done: string) {
    setBusy(action);
    try {
      await guestAction(route.id, grantId, action);
      toast.success(done);
      if (action === "delete") back();
      else void guests.refetch();
    } catch (error) {
      toast.error(failure(error, "暫時無法完成。"));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }
  return (
    <PageState status="ready" skeleton={guestSkeleton}>
      <Section label="訪客">
        <ProfileRow
          avatar={<InitialAvatar name={guest.name ?? guest.email} />}
          name={guest.name ?? <ValueText truncate="middle">{guest.email}</ValueText>}
          subtitle={guest.name ? <ValueText truncate="middle">{guest.email}</ValueText> : undefined}
        />
        <ValueRow
          label="狀態"
          value={statusText[guest.status]}
          tone={guest.status === "active" ? "default" : "muted"}
        />
        <ValueRow label="來源" value={sourceText[guest.source]} />
        <NavigationRow
          title="期限"
          value={guest.expiresAt ? dayText(guest.expiresAt) : "不限"}
          onClick={() => setExpiry(true)}
        />
        <ValueRow
          label="上次登入"
          value={guest.lastSignInAt ? formatShortDate(guest.lastSignInAt) : "還沒登入過"}
        />
        {guest.note && <ValueRow label="備註" detail={guest.note} />}
      </Section>
      <Section
        label="動作"
        footer={guest.status === "revoked" ? undefined : "撤銷後，符合允許規則也不能再登入。"}
      >
        <ActionRow
          icon={LogOut}
          label="登出所有裝置"
          value={guest.sessions ? `${guest.sessions} 個` : "無"}
          disabled={!guest.sessions}
          busy={busy === "sessions/revoke"}
          onClick={() => void act("sessions/revoke", "已登出所有裝置")}
        />
        {guest.status === "revoked" ? (
          <ActionRow
            icon={RotateCcw}
            label="恢復"
            busy={busy === "restore"}
            onClick={() => void act("restore", "已恢復")}
          />
        ) : (
          <ActionRow icon={Ban} label="撤銷" destructive onClick={() => setConfirm("revoke")} />
        )}
        <ActionRow
          icon={Trash2}
          label="從名單移除"
          destructive
          onClick={() => setConfirm("delete")}
        />
      </Section>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        destructive
        busy={busy !== null}
        title={confirm === "revoke" ? `撤銷 ${guest.email}？` : `從名單移除 ${guest.email}？`}
        description={
          confirm === "revoke"
            ? "立即登出，之後不能再登入，直到恢復。"
            : "立即登出並移除；符合允許規則的話，下次仍能登入。"
        }
        confirmLabel={confirm === "revoke" ? "撤銷" : "移除"}
        onConfirm={() =>
          confirm === "revoke" ? act("revoke", "已撤銷") : act("delete", "已從名單移除")
        }
      />
      <OverlaySession value={expiry ? true : null}>
        {(_, control) => (
          <ExpirySheet
            control={control}
            onClose={() => setExpiry(false)}
            onSave={async (expiresAt) => {
              try {
                await updateGuest(route.id, grantId, { expiresAt });
                setExpiry(false);
                void guests.refetch();
                return null;
              } catch (error) {
                return failure(error, "暫時無法儲存。");
              }
            }}
          />
        )}
      </OverlaySession>
    </PageState>
  );
}

function ExpirySheet({
  control,
  onClose,
  onSave,
}: {
  control: OverlayControl;
  onClose: () => void;
  onSave: (expiresAt: string | null) => Promise<string | null>;
}) {
  const [lifetime, setLifetime] = useState<Lifetime>("never");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <EditSheet
      {...control}
      onOpenChange={(open) => !open && onClose()}
      title="期限"
      submitLabel="儲存"
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        const message = await onSave(expiryOf(lifetime));
        setBusy(false);
        if (message) setError(message);
      }}
    >
      <Section label="從今天起">
        <ChoiceRows
          name="guest-expiry"
          value={lifetime}
          onChange={setLifetime}
          options={[...lifetimes]}
        />
      </Section>
    </EditSheet>
  );
}

/** 申請: whether people may ask, and the requests waiting for an answer. */
export function RequestsPage({ route }: PageProps) {
  const externals = useExternals(route.id);
  const client = useQueryClient();
  const requests = useQuery({
    queryKey: ["route-requests", route.id],
    queryFn: ({ signal }) => loadRequests(route.id, signal),
  });
  const [busy, setBusy] = useState<string | null>(null);
  const settings = externals.data?.settings;
  async function decide(id: string, decision: "approve" | "decline") {
    setBusy(`${id}:${decision}`);
    try {
      await decideRequest(route.id, id, decision);
      toast.success(decision === "approve" ? "已核准，已寄信通知" : "已拒絕");
      void requests.refetch();
      void externals.refetch();
    } catch (error) {
      toast.error(failure(error, "暫時無法完成。"));
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
      <Section label="申請" footer="不在名單上的人可以送出申請；核准後會寄信通知。">
        <ToggleRow
          icon={ListChecks}
          label="允許申請使用"
          checked={settings?.requestAccess ?? false}
          disabled={!settings}
          busy={busy === "toggle"}
          onChange={async (requestAccess) => {
            if (!settings) return;
            setBusy("toggle");
            try {
              client.setQueryData(
                ["route-externals", route.id],
                await saveExternalSettings(route.id, { ...settings, requestAccess }),
              );
            } catch (error) {
              toast.error(failure(error, "暫時無法儲存。"));
            } finally {
              setBusy(null);
            }
          }}
        />
      </Section>
      <Section caption="待審">
        <GroupState query={requests}>
          {(list) =>
            list.length ? (
              list.map((item) => (
                <ProfileRow
                  key={item.id}
                  avatar={
                    <InitialAvatar name={item.name ?? item.email} className="size-8 text-xs" />
                  }
                  name={
                    item.name ?? (
                      <ValueText truncate="middle" reveal={false}>
                        {item.email}
                      </ValueText>
                    )
                  }
                  subtitle={[
                    item.name ? item.email : null,
                    item.message,
                    formatShortDate(item.createdAt),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    <span className="flex gap-1">
                      <RowButton
                        destructive
                        busy={busy === `${item.id}:decline`}
                        onClick={() => void decide(item.id, "decline")}
                        label={`拒絕 ${item.email}`}
                      >
                        拒絕
                      </RowButton>
                      <RowButton
                        busy={busy === `${item.id}:approve`}
                        onClick={() => void decide(item.id, "approve")}
                        label={`核准 ${item.email}`}
                      >
                        核准
                      </RowButton>
                    </span>
                  }
                />
              ))
            ) : (
              <ValueRow label="沒有待審的申請" muted />
            )
          }
        </GroupState>
      </Section>
    </>
  );
}

const maxChoices = [DAY, 7 * DAY, 30 * DAY];
const defaultChoices = [0, DAY, 7 * DAY, 30 * DAY];

/** 登入頁與期限: how long guests may stay signed in, the name question and the page's text. */
export function SignInSettingsPage({ route }: PageProps) {
  const externals = useExternals(route.id);
  const client = useQueryClient();
  const [texts, setTexts] = useState<{ welcomeText: string; contactEmail: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const settings = externals.data?.settings;
  const settingsSkeleton = <ListSkeleton variant="value" caption groups={2} rows={3} />;
  if (!settings)
    return (
      <PageState
        status={externals.isError ? "error" : "loading"}
        onRetry={() => void externals.refetch()}
        skeleton={settingsSkeleton}
      />
    );
  const current = texts ?? {
    welcomeText: settings.welcomeText ?? "",
    contactEmail: settings.contactEmail ?? "",
  };
  async function save(patch: Partial<ExternalSettings>) {
    if (busy || !settings) return;
    setBusy(true);
    try {
      const next = { ...settings, ...patch };
      if (next.defaultSessionSeconds > next.maxSessionSeconds)
        next.defaultSessionSeconds = next.maxSessionSeconds;
      client.setQueryData(
        ["route-externals", route.id],
        await saveExternalSettings(route.id, next),
      );
      setTexts(null);
    } catch (error) {
      toast.error(failure(error, "暫時無法儲存。"));
    } finally {
      setBusy(false);
    }
  }
  const grantDays = settings.defaultGrantDays;
  return (
    <PageState status="ready" skeleton={settingsSkeleton}>
      <Section caption="最長保持登入" info="訪客登入時自己選，最長不超過這裡；全站上限 30 天。">
        <ChoiceRows
          name="max-stay"
          value={String(settings.maxSessionSeconds)}
          onChange={(value) => void save({ maxSessionSeconds: Number(value) })}
          options={maxChoices.map((value) => ({ value: String(value), label: daysText(value) }))}
        />
      </Section>
      <Section caption="預設">
        <ChoiceRows
          name="default-stay"
          value={String(Math.min(settings.defaultSessionSeconds, settings.maxSessionSeconds))}
          onChange={(value) => void save({ defaultSessionSeconds: Number(value) })}
          options={defaultChoices
            .filter((value) => value <= settings.maxSessionSeconds)
            .map((value) => ({ value: String(value), label: daysText(value) }))}
        />
      </Section>
      <Section caption="詢問名字" info="名字是訪客自己填的，應用收到時不代表已驗證。">
        <ChoiceRows
          name="name-mode"
          value={settings.nameMode}
          onChange={(nameMode) => void save({ nameMode })}
          options={[
            { value: "OFF", label: "不詢問" },
            { value: "OPTIONAL", label: "選填" },
            { value: "REQUIRED", label: "必填" },
          ]}
        />
      </Section>
      <Section caption="邀請與核准的期限">
        <ChoiceRows
          name="grant-days"
          value={grantDays === null ? "never" : String(grantDays)}
          onChange={(value) =>
            void save({ defaultGrantDays: value === "never" ? null : Number(value) })
          }
          options={[...lifetimes]}
        />
      </Section>
      <Section caption="登入頁">
        <FieldRow id="welcome-text" label="歡迎文字" stacked>
          <textarea
            id="welcome-text"
            value={current.welcomeText}
            maxLength={500}
            rows={2}
            onChange={(event) => setTexts({ ...current, welcomeText: event.target.value })}
            className={cn(insetControl, "resize-none py-2")}
          />
        </FieldRow>
        <FieldRow id="contact-email" label="聯絡信箱">
          <input
            id="contact-email"
            type="email"
            value={current.contactEmail}
            onChange={(event) => setTexts({ ...current, contactEmail: event.target.value })}
            placeholder="name@example.org"
            className={insetControl}
          />
        </FieldRow>
        <ActionRow
          label="儲存"
          busy={busy}
          disabled={texts === null}
          onClick={() =>
            void save({
              welcomeText: current.welcomeText.trim() || null,
              contactEmail: current.contactEmail.trim() || null,
            })
          }
        />
      </Section>
    </PageState>
  );
}

import { OverlaySession } from "@/ui/overlay-session";
import { Globe, Network, Plus, ShieldCheck, Timer, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@/components/deletion-review";
import { EditSheet } from "@/components/edit-sheet";
import { InfoTip } from "@/components/info-tip";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { PageHeader } from "@/components/page-layout";
import { PageState } from "@/components/loading";
import { ListSkeleton } from "@/components/skeletons";
import { StatusText } from "@/components/status-text";
import { SwipeRow } from "@/components/swipe-row";
import { useNow } from "@/hooks/use-now";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  clearSignInBlock,
  loadSignInProtection,
  protectionError,
  trustNetwork,
  untrustNetwork,
  type SignInBlock,
  type SignInProtection,
  type TrustedNetwork,
} from "../sign-in-protection/client";

const crumbs = [
  { label: "管理主控台", href: "/admin" },
  { label: "登入防護", href: "/admin/sign-in" },
];

const when = (iso: string) =>
  new Date(iso).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const isActive = (block: SignInBlock, now: number) =>
  !block.clearedAt && new Date(block.expiresAt).getTime() > now;
const span = (seconds: number) =>
  seconds >= 3600 ? `${seconds / 3600} 小時` : `${Math.round(seconds / 60)} 分鐘`;

/**
 * 登入防護: who is blocked now (解除, or trust their network), the trusted networks, and the
 * limits behind ⓘ. Blocks end by themselves; this page is for the ones that should not wait.
 */
export function SignInProtectionPage() {
  const [resource, reload] = useResource(
    loadSignInProtection,
    ["admin", "sign-in-protection"],
    true,
    true,
  );
  return (
    <>
      <PageHeader
        breadcrumbs={crumbs}
        title="登入防護"
        info="擋下自動化的登入嘗試。封鎖會自動到期，信任網段不受影響。"
        refreshing={resource.status === "ready" && resource.refreshing}
      />
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton rows={3} />}
      >
        {resource.status === "ready" && <Protection data={resource.value} reload={reload} />}
      </PageState>
    </>
  );
}

function Protection({ data, reload }: { data: SignInProtection; reload: () => void }) {
  const [open, setOpen] = useState<SignInBlock | null>(null);
  const [clearing, setClearing] = useState(false);
  const [adding, setAdding] = useState<{ cidr: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<TrustedNetwork | null>(null);
  // A swipe or trash press waits here for the DeletionReview's answer (closed = the answer).
  const answer = useRef<((removed: boolean) => void) | null>(null);
  const removedNow = useRef(false);

  // Blocks move to 最近 7 天 as they expire while the page is open.
  const now = useNow(30_000);
  const active = data.blocks.filter((block) => isActive(block, now));
  const recent = data.blocks.filter((block) => !isActive(block, now)).slice(0, 20);

  async function clear(block: SignInBlock) {
    setClearing(true);
    try {
      await clearSignInBlock(block.id);
      toast.success(`已解除 ${block.subject}`);
      setOpen(null);
      reload();
    } catch (failure) {
      toast.error(protectionError(failure) ?? errorMessage(failure, "暫時無法解除。"));
    } finally {
      setClearing(false);
    }
  }

  async function add() {
    if (!adding) return;
    setBusy(true);
    setError("");
    try {
      const network = await trustNetwork(adding.cidr, adding.label.trim());
      toast.success(`已信任 ${network.cidr}`);
      setAdding(null);
      reload();
    } catch (failure) {
      setError(protectionError(failure) ?? errorMessage(failure, "暫時無法新增網段。"));
    } finally {
      setBusy(false);
    }
  }

  /** Opens the review for one network; resolves when the review closes. */
  function askRemove(network: TrustedNetwork) {
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
      removedNow.current = false;
      setRemoving(network);
    });
  }

  async function remove(): Promise<boolean> {
    if (!removing) return false;
    try {
      await untrustNetwork(removing.id);
      toast.success(`已移除 ${removing.cidr}`);
      removedNow.current = true;
      reload();
      return true;
    } catch (failure) {
      toast.error(protectionError(failure) ?? errorMessage(failure, "暫時無法移除網段。"));
      return false;
    }
  }

  const blockRow = (block: SignInBlock, current: boolean) => (
    <Row
      key={block.id}
      icon={block.kind === "ip" ? Globe : UserRound}
      label={<span className="font-mono break-all">{block.subject}</span>}
      detail={
        current
          ? `${block.reasonLabel} · ${when(block.expiresAt)} 解除`
          : `${block.reasonLabel} · ${block.clearedAt ? "已解除" : "已到期"}`
      }
      chevron
      onClick={() => setOpen(block)}
    />
  );

  return (
    <>
      <InsetGroup
        caption="狀態"
        info="人機驗證用 Cloudflare Turnstile，只在輸入帳號寄送登入碼時檢查；信任網段與登入過的瀏覽器不需要。設定 TURNSTILE_SITE_KEY 與 TURNSTILE_SECRET_KEY 後啟用。"
      >
        <Row
          icon={ShieldCheck}
          label="人機驗證"
          value={<StatusText label={data.turnstile ? "已啟用" : "未設定"} tone="quiet" />}
        />
        <Row
          icon={Globe}
          label="你的位址"
          detail={data.you.trusted ? "在信任網段內" : "不在信任網段內"}
          value={<span className="font-mono">{data.you.address ?? "不明"}</span>}
        />
        <Row
          icon={Timer}
          label={
            <>
              限制
              <InfoTip label="限制">
                <Rules data={data} />
              </InfoTip>
            </>
          }
          value={`封鎖 ${data.steps.map(span).join("、")}`}
        />
      </InsetGroup>

      <InsetGroup caption="封鎖中">
        {active.length ? (
          active.map((block) => blockRow(block, true))
        ) : (
          <Row label="目前沒有封鎖" disabled />
        )}
      </InsetGroup>

      {recent.length > 0 && (
        <InsetGroup caption="最近 7 天">{recent.map((block) => blockRow(block, false))}</InsetGroup>
      )}

      <InsetGroup
        caption="信任網段"
        info="這些網段不受單一位址的次數限制，也不需要人機驗證。同一帳號輸錯太多次仍會暫停。"
      >
        {data.networks.map((network) => (
          // Swipe (or the trash button) asks through the same review as before; a yes removes it.
          <SwipeRow
            key={network.id}
            name={`信任網段 ${network.cidr}`}
            confirmDelete={() => askRemove(network)}
            onDelete={() => undefined}
          >
            <Row
              as="div"
              icon={Network}
              label={<span className="font-mono">{network.cidr}</span>}
              detail={network.label}
            />
          </SwipeRow>
        ))}
        <Row
          icon={Plus}
          label="新增信任網段"
          action
          onClick={() => {
            setError("");
            setAdding({ cidr: "", label: "" });
          }}
        />
      </InsetGroup>

      <EditSheet
        open={open !== null}
        onOpenChange={(next) => !next && setOpen(null)}
        title={open?.kind === "account" ? "帳號暫停" : "位址封鎖"}
      >
        {open && (
          <>
            <InsetGroup inset label="封鎖">
              <Row
                label={open.kind === "ip" ? "位址" : "帳號"}
                value={<span className="font-mono">{open.subject}</span>}
              />
              <Row label="原因" value={open.reasonLabel} />
              <Row label="第幾次" value={`24 小時內第 ${open.level} 次`} />
              <Row label="封鎖後嘗試" value={`${Math.max(0, open.hits - 1)} 次`} />
              <Row label="開始" value={when(open.firstSeenAt)} />
              <Row label="最後一次" value={when(open.lastSeenAt)} />
              <Row
                label={open.clearedAt ? "解除" : "到期"}
                value={when(open.clearedAt ?? open.expiresAt)}
              />
            </InsetGroup>
            {(isActive(open, now) || open.suggestedNetwork) && (
              <InsetGroup inset label="動作">
                {isActive(open, now) && (
                  <Row
                    label="解除"
                    action
                    busy={clearing}
                    disabled={clearing}
                    onClick={() => void clear(open)}
                  />
                )}
                {open.suggestedNetwork && (
                  <Row
                    label="加入信任網段"
                    action
                    disabled={clearing}
                    onClick={() => {
                      const cidr = open.suggestedNetwork!;
                      setOpen(null);
                      setError("");
                      setAdding({ cidr, label: "" });
                    }}
                  />
                )}
              </InsetGroup>
            )}
          </>
        )}
      </EditSheet>

      <EditSheet
        open={adding !== null}
        onOpenChange={(next) => !next && setAdding(null)}
        title="新增信任網段"
        info="只加入你信任的辦公室、校園或 VPN 網段。這些位址目前的封鎖會一併解除。"
        submitLabel="新增"
        busy={busy}
        disabled={!adding?.cidr || !adding.label.trim()}
        error={error}
        onSubmit={() => void add()}
      >
        <InsetGroup inset label="網段" footnote="例如 203.0.113.0/24、2001:db8::/48。">
          <FieldRow id="trusted-cidr" label="CIDR">
            <input
              id="trusted-cidr"
              value={adding?.cidr ?? ""}
              onChange={(event) => {
                setAdding((current) => current && { ...current, cidr: event.target.value.trim() });
                setError("");
              }}
              spellCheck={false}
              autoCapitalize="off"
              placeholder="203.0.113.0/24"
              className={cn(insetControl, "font-mono")}
            />
          </FieldRow>
          <FieldRow id="trusted-label" label="說明">
            <input
              id="trusted-label"
              value={adding?.label ?? ""}
              onChange={(event) =>
                setAdding((current) => current && { ...current, label: event.target.value })
              }
              maxLength={80}
              placeholder="辦公室 VPN"
              className={insetControl}
            />
          </FieldRow>
        </InsetGroup>
      </EditSheet>

      <OverlaySession value={removing}>
        {(removing, control) => (
          <DeletionReview
            {...control}
            onOpenChange={(next) => {
              if (next) return;
              setRemoving(null);
              const settle = answer.current;
              answer.current = null;
              settle?.(removedNow.current);
            }}
            title={`移除 ${removing.cidr}？`}
            verb="移除"
            removedHeading="一起取消"
            removed={[
              `信任網段 ${removing.cidr}（${removing.label}）`,
              "這些位址免人機驗證與較寬的次數限制",
            ]}
            kept={["目前的登入與裝置"]}
            hold={false}
            confirmLabel="移除網段"
            onDelete={remove}
          />
        )}
      </OverlaySession>
    </>
  );
}

/** The limits, for the ⓘ. */
function Rules({ data }: { data: SignInProtection }) {
  return (
    <span className="grid gap-2">
      <span>次數上限（信任網段只套用帳號的上限）：</span>
      <span className="grid gap-1">
        {data.rules.map((rule) => (
          <span key={rule.name}>
            {rule.label}：{rule.limit}
          </span>
        ))}
      </span>
      <span>
        超過就封鎖，24 小時內依序 {data.steps.map(span).join("、")}，到期自動解除。Cloudflare
        無法連線時，次數上限改為 1/{data.strictDivisor}。
      </span>
    </span>
  );
}

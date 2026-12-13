import { OverlaySession, type OverlayControl } from "@/ui/overlay-session";
import { Globe, KeyRound, KeySquare, Lock, Plus, Route as RouteIcon, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { cn } from "@/lib/utils";
import { ruleMethods, updateAppRoute, type AppRoute, type RuleMode } from "../client";
import { recordEdit } from "../lib/route-saves";
import { CheckRows, ChoiceRows, InsetSelect } from "@/components/choice-rows";
import { routeErrorMessage } from "./shared";

type RuleAudience = AppRoute["rules"][number]["audience"];
type Method = (typeof ruleMethods)[number];
type DraftRule = {
  key: string;
  prefix: string;
  methods: Method[];
  mode: RuleMode;
  audience: RuleAudience;
};
const audiences: { value: RuleAudience; label: string }[] = [
  { value: "ANY", label: "所有可登入的人" },
  { value: "MEMBERS", label: "只限成員" },
  { value: "EXTERNALS", label: "只限外部人員" },
];
const audienceLabel = (audience: RuleAudience) =>
  audiences.find((item) => item.value === audience)!.label;

/** What paths without a rule need: the route's own mode. */
const routeModeLabel = (route: AppRoute) =>
  route.accessPolicy.mode === "PUBLIC" ? "免登入" : "需要登入";

const modes: { value: RuleMode; label: string; hint: string; icon: typeof Globe }[] = [
  { value: "PUBLIC", label: "免登入", hint: "任何人都能開啟", icon: Globe },
  { value: "SSO", label: "需要登入", hint: "照「存取」的設定", icon: Lock },
  { value: "SSO_OR_TOKEN", label: "登入或權杖", hint: "瀏覽器登入，或工具帶權杖", icon: KeyRound },
  { value: "TOKEN", label: "只限權杖", hint: "只給工具與腳本", icon: KeySquare },
];
const modeIcon = (mode: RuleMode) => modes.find((item) => item.value === mode)!.icon;
const draftRules = (route: AppRoute): DraftRule[] =>
  route.rules.map((rule) => ({ ...rule, key: rule.id, methods: [...rule.methods] }));
const modeLabel = (mode: RuleMode) => modes.find((item) => item.value === mode)!.label;
const PREFIX = /^(?:\/[A-Za-z0-9._~@:+-]+)+$/;

/** "/api/" → "/api"; null when the path cannot be a rule. */
function normalize(text: string): string | null {
  const value = `/${text.trim().replace(/^\/+/, "").replace(/\/+$/, "")}`;
  if (!PREFIX.test(value) || value === "/_keyway" || value.startsWith("/_keyway/")) return null;
  if (value.split("/").some((part) => part === "." || part === "..")) return null;
  return value;
}

/** Which rule a request would get: the longest prefix, method-specific first. */
function matchRule(rules: DraftRule[], path: string, method: Method) {
  return rules
    .map((rule) => ({ rule, prefix: normalize(rule.prefix) }))
    .filter(
      ({ rule, prefix }) =>
        prefix &&
        (path === prefix || path.startsWith(`${prefix}/`)) &&
        (!rule.methods.length || rule.methods.includes(method)),
    )
    .sort(
      (a, b) =>
        b.prefix!.length - a.prefix!.length ||
        Number(b.rule.methods.length > 0) - Number(a.rule.methods.length > 0),
    )[0]?.rule;
}

type Editing = { rule: DraftRule; isNew: boolean } | "header" | null;
type Payload = { rules: DraftRule[]; tokenHeader: string | null };

/**
 * 規則 of a route: paths with their own access mode, and where tools put their access token.
 * Each rule opens in a sheet; saving applies at once, like every route setting (概覽 offers
 * 復原). Saves are made against the route as last read, so a stale edit is refused, not lost.
 */
export function RulesView({ route, reload }: { route: AppRoute; reload: () => void }) {
  const rules = draftRules(route);
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<{ payload: Payload; paths: string[] } | null>(null);
  const [probe, setProbe] = useState("/api/tags");
  const [probeMethod, setProbeMethod] = useState<Method>("GET");

  const usesTokens = rules.some((rule) => rule.mode === "SSO_OR_TOKEN" || rule.mode === "TOKEN");
  const probePath = normalize(probe) ?? "/";
  const matched = matchRule(rules, probePath, probeMethod);

  async function save(payload: Payload) {
    setBusy(true);
    setError("");
    try {
      const saved = await updateAppRoute(route.id, route.revision, {
        rules: payload.rules.map((rule) => ({
          prefix: normalize(rule.prefix) ?? rule.prefix,
          methods: rule.methods,
          mode: rule.mode,
          audience: rule.audience,
        })),
        tokenHeader: payload.tokenHeader,
      });
      recordEdit(route.id, saved.receipt, route.revision);
      toast.success("已儲存，立即生效");
      setEditing(null);
      reload();
    } catch (failure) {
      const message = routeErrorMessage(failure, "暫時無法儲存。");
      if (editing) setError(message);
      else toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  /** Paths a change newly opens to everyone: asked first unless the route is public anyway. */
  function submit(payload: Payload) {
    const paths = payload.rules
      .filter(
        (rule) =>
          rule.mode === "PUBLIC" &&
          !route.rules.some(
            (old) => old.mode === "PUBLIC" && old.prefix === normalize(rule.prefix),
          ),
      )
      .map((rule) => normalize(rule.prefix) ?? rule.prefix);
    if (route.accessPolicy.mode !== "PUBLIC" && paths.length) setConfirm({ payload, paths });
    else void save(payload);
  }

  const open = (next: Editing) => {
    setError("");
    setEditing(next);
  };
  const methodsText = (rule: DraftRule) =>
    rule.methods.length ? rule.methods.join("、") : "全部方法";
  const bothAudiences = route.accessPolicy.members.enabled && route.accessPolicy.externals.enabled;
  const ruleDetail = (rule: DraftRule) =>
    [
      modeLabel(rule.mode),
      methodsText(rule),
      ...(rule.audience !== "ANY" ? [audienceLabel(rule.audience)] : []),
    ].join(" · ");

  return (
    <>
      <InsetGroup
        caption="路徑規則"
        info="讓個別路徑有自己的存取方式，例如 /api 改用存取權杖。路徑涵蓋底下所有路徑；最長的優先，同一路徑指定方法的優先。"
      >
        {rules.map((rule) => (
          <Row
            key={rule.key}
            icon={modeIcon(rule.mode)}
            label={<span className="font-mono">{rule.prefix}</span>}
            detail={ruleDetail(rule)}
            chevron
            onClick={() => open({ rule, isNew: false })}
          />
        ))}
        <Row icon={RouteIcon} label="其他路徑" value={routeModeLabel(route)} tone="muted" />
        <Row
          icon={Plus}
          label="新增規則"
          action
          onClick={() =>
            open({
              rule: {
                key: crypto.randomUUID(),
                prefix: "",
                methods: [],
                mode: "SSO_OR_TOKEN",
                audience: "ANY",
              },
              isNew: true,
            })
          }
        />
      </InsetGroup>

      {usesTokens && (
        <InsetGroup
          caption="權杖"
          info="多數工具的「API key」欄位會送 Authorization: Bearer。應用自己也用 Authorization 時，才改用自訂標頭。閘道驗證後會拿掉權杖，應用收不到。"
        >
          <Row
            icon={KeyRound}
            label="標頭"
            value={<span className="font-mono">{route.tokenHeader ?? "Authorization"}</span>}
            chevron
            onClick={() => open("header")}
          />
        </InsetGroup>
      )}

      <InsetGroup caption="試試看" info="輸入路徑與方法，看會套用哪條規則。">
        <FieldRow id="rule-probe-method" label="方法">
          <InsetSelect
            id="rule-probe-method"
            value={probeMethod}
            onChange={(event) => setProbeMethod(event.target.value as Method)}
            className="font-mono"
          >
            {ruleMethods.map((method) => (
              <option key={method}>{method}</option>
            ))}
          </InsetSelect>
        </FieldRow>
        <FieldRow id="rule-probe-path" label="路徑">
          <input
            id="rule-probe-path"
            value={probe}
            onChange={(event) => setProbe(event.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            className={cn(insetControl, "font-mono")}
          />
        </FieldRow>
        <li aria-live="polite" className="pl-4">
          <span className="flex min-h-12 items-center gap-3 pr-4 text-[15px] [li+li_&]:border-t [li+li_&]:border-border/80">
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted-foreground">套用 </span>
              <span className="font-mono">{matched ? normalize(matched.prefix) : "其他路徑"}</span>
            </span>
            <span className="shrink-0 font-medium">
              {matched ? modeLabel(matched.mode) : routeModeLabel(route)}
            </span>
          </span>
        </li>
      </InsetGroup>

      <OverlaySession value={editing === "header" ? null : editing}>
        {(editing, control) => (
          <RuleSheet
            control={control}
            key={editing.rule.key}
            rule={editing.rule}
            isNew={editing.isNew}
            audienceChoice={bothAudiences}
            busy={busy}
            error={error}
            onClose={() => setEditing(null)}
            onSave={(next) =>
              submit({
                rules: editing.isNew
                  ? [...rules, next]
                  : rules.map((rule) => (rule.key === next.key ? next : rule)),
                tokenHeader: route.tokenHeader,
              })
            }
            onDelete={() =>
              void save({
                rules: rules.filter((rule) => rule.key !== editing.rule.key),
                tokenHeader: route.tokenHeader,
              })
            }
          />
        )}
      </OverlaySession>
      <OverlaySession value={editing === "header" ? true : null}>
        {(_, control) => (
          <HeaderSheet
            control={control}
            header={route.tokenHeader}
            busy={busy}
            error={error}
            onClose={() => setEditing(null)}
            onSave={(tokenHeader) => void save({ rules, tokenHeader })}
          />
        )}
      </OverlaySession>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(value) => !value && setConfirm(null)}
        destructive
        busy={busy}
        title="這些路徑改為免登入？"
        description={`任何人都能立即開啟 ${confirm?.paths.join("、") ?? ""}，不需登入。`}
        confirmLabel="改為免登入"
        onConfirm={() => {
          const next = confirm;
          setConfirm(null);
          if (next) void save(next.payload);
        }}
      />
    </>
  );
}

/** One rule: its path, how it is opened, and for which methods. */
function RuleSheet({
  control,
  rule,
  isNew,
  audienceChoice,
  busy,
  error,
  onClose,
  onSave,
  onDelete,
}: {
  control: OverlayControl;
  rule: DraftRule;
  isNew: boolean;
  audienceChoice: boolean;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (rule: DraftRule) => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(rule);
  const [touched, setTouched] = useState(false);
  const bad = !normalize(draft.prefix);
  const update = (patch: Partial<DraftRule>) => setDraft((current) => ({ ...current, ...patch }));
  return (
    <EditSheet
      {...control}
      onOpenChange={(open) => !open && onClose()}
      title={isNew ? "新增規則" : "規則"}
      submitLabel={isNew ? "新增" : "儲存"}
      busy={busy}
      disabled={bad || JSON.stringify(draft) === JSON.stringify(rule)}
      error={error}
      onSubmit={() => onSave(draft)}
    >
      <InsetGroup inset label="路徑">
        <FieldRow
          id="rule-prefix"
          label="路徑"
          hint={
            touched && bad ? (
              <span className="text-destructive">以 / 開頭，例如 /api</span>
            ) : undefined
          }
        >
          <input
            id="rule-prefix"
            value={draft.prefix}
            onChange={(event) => update({ prefix: event.target.value })}
            onBlur={() => setTouched(true)}
            aria-invalid={touched && bad}
            placeholder="/api"
            spellCheck={false}
            autoCapitalize="off"
            className={cn(insetControl, "font-mono")}
          />
        </FieldRow>
      </InsetGroup>
      <InsetGroup inset caption="存取方式">
        <ChoiceRows
          name="rule-mode"
          value={draft.mode}
          onChange={(mode) => update({ mode })}
          options={modes}
        />
      </InsetGroup>
      {(audienceChoice || draft.audience !== "ANY") && draft.mode !== "TOKEN" && (
        <InsetGroup inset caption="登入身分" info="登入的人之中，誰能開啟這個路徑。">
          <ChoiceRows
            name="rule-audience"
            value={draft.audience}
            onChange={(audience) => update({ audience })}
            options={audiences}
          />
        </InsetGroup>
      )}
      <InsetGroup inset caption="方法" footnote="不選就是全部方法。">
        <CheckRows
          options={ruleMethods.map((method) => ({
            key: method,
            label: <span className="font-mono text-[14px]">{method}</span>,
          }))}
          value={draft.methods}
          onChange={(methods) =>
            update({ methods: ruleMethods.filter((method) => methods.includes(method)) })
          }
        />
      </InsetGroup>
      {!isNew && (
        <InsetGroup inset label="刪除規則">
          <Row icon={Trash2} label="刪除規則" destructive busy={busy} onClick={onDelete} />
        </InsetGroup>
      )}
    </EditSheet>
  );
}

/** Where tools put their access token: the standard Bearer header, or a custom one. */
function HeaderSheet({
  control,
  header,
  busy,
  error,
  onClose,
  onSave,
}: {
  control: OverlayControl;
  header: string | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (header: string | null) => void;
}) {
  const [custom, setCustom] = useState(header !== null);
  const [name, setName] = useState(header ?? "");
  const next = custom && name.trim() ? name.trim() : null;
  return (
    <EditSheet
      {...control}
      onOpenChange={(open) => !open && onClose()}
      title="權杖標頭"
      info="閘道驗證後會拿掉權杖，應用收不到。"
      submitLabel="儲存"
      busy={busy}
      disabled={next === header || (custom && !name.trim())}
      error={error}
      onSubmit={() => onSave(next)}
    >
      <InsetGroup inset label="權杖標頭">
        <ChoiceRows
          name="token-header"
          value={custom ? "custom" : "bearer"}
          onChange={(value) => setCustom(value === "custom")}
          options={[
            {
              value: "bearer",
              label: <span className="font-mono text-[14px]">Authorization: Bearer</span>,
              hint: "建議，相容 Ollama／OpenAI 類工具",
            },
            { value: "custom", label: "自訂標頭" },
          ]}
        />
      </InsetGroup>
      {custom && (
        <InsetGroup inset label="自訂標頭名稱" footnote="以 X- 開頭，例如 X-Api-Key。">
          <FieldRow id="token-header-name" label="名稱">
            <input
              id="token-header-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="X-Api-Key"
              spellCheck={false}
              autoCapitalize="off"
              className={cn(insetControl, "font-mono")}
            />
          </FieldRow>
        </InsetGroup>
      )}
    </EditSheet>
  );
}

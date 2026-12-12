import { DirectoryPosition, newEntry } from "@/features/catalog/directory-position";
import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { effectiveHost, routeSuffixes, takenCustomHosts } from "../client";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { ApiError } from "@/api/client";
import { useFlowDialog } from "@/components/flow-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InsetGroup } from "@/components/inset-group";
import { FlowActions, useFlowProgress } from "@/features/applications/components/flow-actions";
import { createAppRoute, probeUpstream, type AppRoute, type AppRoutesOverview } from "../client";
import { recordSave } from "../lib/route-saves";
import {
  AccessFields,
  AllowlistFields,
  GeneralFields,
  IngressFields,
  ListingFields,
  TargetFields,
  toInput,
  type Draft,
} from "./route-fields";
import { ingressLabel, accessText, routeErrorMessage, upstreamText } from "./shared";

/** The step whose fields a server refusal is about. */
const stepOf: Record<string, number> = {
  invalid_hostname: 0,
  reserved_hostname: 0,
  hostname_exists: 0,
  not_ip: 1,
  blocked_target: 1,
  network_not_approved: 1,
  roles_required: 2,
  unknown_role: 2,
};

const steps = [
  { title: "名稱與網址", info: null, Fields: GeneralFields },
  { title: "目的服務", info: "提供服務的 IP 位址。", Fields: TargetFields },
  { title: "誰可以開啟", info: "之後隨時能改。", Fields: AccessFields },
  { title: "檢查並建立", info: "建立後網址立即開始運作；10 秒內可以復原。", Fields: null },
] as const;

function Summary({ draft, data }: { draft: Draft; data: AppRoutesOverview }) {
  const input = toInput(draft);
  const rows: [string, string][] = [
    ["名稱", input.name],
    [
      "網址",
      effectiveHost({ ...input, customHost: input.customHost ?? null }, routeSuffixes(data)),
    ],
    ["入口", ingressLabel[input.ingress ?? "WAN"]],
    ["目的服務", upstreamText(input)],
    ["誰可以開啟", accessText(draft, data.roles)],
    ...(input.listed ? [["類別", input.category ?? DEFAULT_CATEGORY] as [string, string]] : []),
  ];
  return (
    <InsetGroup label="摘要">
      {rows.map(([label, value]) => (
        <li key={label} className="pl-4">
          <div className="flex min-h-12 items-baseline gap-3 py-3 pr-4 text-[15px] [li+li_&]:border-t [li+li_&]:border-border/80">
            <span className="w-[6.5rem] shrink-0 sm:w-32">{label}</span>
            <span className="min-w-0 flex-1 text-right break-words text-muted-foreground">
              {value}
            </span>
          </div>
        </li>
      ))}
    </InsetGroup>
  );
}

/** A route in three short steps and a review, then its entry's page. */
export function NewRouteView({
  data,
  categories,
  back,
  onCreated,
  onProgress,
  reload,
}: {
  data: AppRoutesOverview;
  /** The shared category list. */
  categories: string[];
  /** 取消 on the first step: back to the picker (the dialog keeps its frame). */
  back: () => void;
  onCreated: (route: AppRoute, after?: string | null) => Promise<void>;
  /** The step list and the current step, for the dialog's progress line. */
  onProgress?: (progress: { steps: string[]; current: number }) => void;
  reload: () => void;
}) {
  const reduced = useReducedMotion();
  const flow = useFlowDialog();
  const formId = useId();
  const member = data.roles.some((role) => role.key === "member") ? ["member"] : [];
  const [placement, setPlacement] = useState<{
    category: string;
    after: string | null | undefined;
  }>();
  const [draft, setDraft] = useState<Draft>({
    name: "",
    hostnameLabel: "",
    ...(data.zonesEnabled ? { zone: "MEMBER" as const } : {}),
    customHost: null,
    // New routes are public by default.
    ingress: "WAN",
    upstream: { scheme: "http", host: "", port: 80, insecure: false },
    enabled: true,
    access: "SSO",
    accessRoles: member,
    allowlistText: "",
    listed: true,
    directoryRoles: member,
    category: DEFAULT_CATEGORY,
  });
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmPublic, setConfirmPublic] = useState(false);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    setError("");
    flow?.scrollTop();
  };
  useFlowProgress(
    onProgress,
    steps.map((item) => item.title),
    step,
  );
  // Input the person has typed: closing or going back asks first (FlowDialog).
  const dirty =
    draft.name.trim() !== "" || draft.hostnameLabel !== "" || draft.upstream?.host !== "";
  useEffect(() => {
    flow?.setDirty(dirty);
  }, [flow, dirty]);

  const category = draft.category ?? DEFAULT_CATEGORY;
  const after = placement?.category === category ? placement.after : undefined;
  async function create() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { route, receipt } = await createAppRoute(toInput(draft));
      recordSave({ routeId: route.id, receipt, label: "已建立", undo: { kind: "delete" } });
      await onCreated(route, draft.listed ? after : undefined);
      reload();
    } catch (failure) {
      const target = failure instanceof ApiError && failure.code ? stepOf[failure.code] : undefined;
      if (target !== undefined) moveTo(target);
      setError(routeErrorMessage(failure, "暫時無法建立這個自架服務。"));
    } finally {
      setBusy(false);
    }
  }

  /** Public routes are confirmed; then the save goes through. */
  function confirmThenCreate() {
    if (draft.access === "PUBLIC") setConfirmPublic(true);
    else void create();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < steps.length - 1) return moveTo(step + 1);
    if (busy || checking) return;
    // The gateways try the service first; a failure warns but never blocks the save.
    const upstream = toInput(draft).upstream;
    if (upstream) {
      setChecking(true);
      const probe = await probeUpstream(upstream);
      setChecking(false);
      if (probe.status === "failed") return setUnreachable(probe.reason ?? "無法連線");
    }
    confirmThenCreate();
  }

  const current = steps[step]!;
  const Fields = current.Fields;
  const props = {
    draft,
    set,
    suffixes: routeSuffixes(data),
    roles: data.roles,
    networks: data.networks,
    allowAnyUpstream: data.allowAnyUpstream,
    wanConfigured: data.wanConfigured,
    wanAddress: data.wanAddress,
    categories,
    hosts: { allowed: data.customHosts, taken: takenCustomHosts(data.routes) },
  };
  return (
    <>
      <form id={formId} onSubmit={(event) => void submit(event)}>
        {current.info && <p className="mb-4 text-[13px] text-muted-foreground">{current.info}</p>}
        {/* Steps only enter (docs/UI-PATTERNS.md §5): a fast 下一步 never leaves a blank. */}
        <m.div
          key={step}
          initial={reduced ? false : { opacity: 0, x: direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {Fields ? (
            <>
              <Fields {...props} />
              {step === 0 && <IngressFields {...props} />}
            </>
          ) : (
            <>
              <Summary draft={draft} data={data} />
              <AllowlistFields {...props} />
              <ListingFields {...props} />
              {draft.listed && (
                <DirectoryPosition
                  target={newEntry(category)}
                  after={after}
                  onChange={(value) => setPlacement({ category, after: value })}
                />
              )}
            </>
          )}
        </m.div>
      </form>
      <FlowActions
        formId={formId}
        label={step < steps.length - 1 ? "下一步" : checking ? "測試連線中…" : "建立自架服務"}
        busy={busy || checking}
        error={error}
        secondary={{
          label: step === 0 ? "取消" : "上一步",
          onClick: () => (step === 0 ? (flow ? flow.leave(back) : back()) : moveTo(step - 1)),
        }}
      />
      <ConfirmDialog
        open={unreachable !== null}
        onOpenChange={(open) => !open && setUnreachable(null)}
        title={`目的服務沒有回應（${unreachable ?? ""}），仍要建立？`}
        description="服務開始監聽前，網址會回應錯誤。"
        confirmLabel="仍要建立"
        onConfirm={() => {
          setUnreachable(null);
          confirmThenCreate();
        }}
      />
      <ConfirmDialog
        open={confirmPublic}
        onOpenChange={setConfirmPublic}
        destructive
        busy={busy}
        title="建立免登入自架服務？"
        description="建立後任何人都能直接開啟，不需登入。"
        confirmLabel="建立免登入自架服務"
        onConfirm={() => {
          setConfirmPublic(false);
          void create();
        }}
      />
    </>
  );
}

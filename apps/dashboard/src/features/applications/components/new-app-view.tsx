import { DirectoryPosition, newEntry, type Placement } from "@/features/catalog/directory-position";
import { ToggleRow } from "@/ui/list";
import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { type AdminApp } from "@/api/contract";
import type { CreateApplicationInput } from "@/api/client";
import { useFlowDialog } from "@/components/flow-dialog";
import { InfoTip } from "@/components/info-tip";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SsoSettings } from "../sso-client";
import { FlowActions, useFlowProgress } from "./flow-actions";
import {
  CategoryRows,
  RoleRows,
  roleText,
  SelectRows,
  textareaControl,
  typeMeta,
} from "./app-shared";
import {
  initialSettings,
  normalizedSettings,
  settingsComplete,
  SsoSettingsForm,
} from "./sso-settings-form";

type AppType = AdminApp["type"];
type SsoType = "OIDC" | "SAML";
const ssoTypes: SsoType[] = ["OIDC", "SAML"];
type Step = { key: "type" | "basics" | "sso" | "access" | "confirm"; title: string; info?: string };

const urlInfo = "HTTPS（本機可用 HTTP），不含帳密、查詢或片段。";

/** A sign-in app for a route: prefilled from the route, never listed on its own. */
export type RouteSsoDraft = {
  name: string;
  slug: string;
  category: string;
  url: string;
  /** An example callback on the route's host; the exact path depends on the service. */
  redirectPlaceholder: string;
};

/**
 * A new bookmark or SSO app in short steps (what to add was chosen just before); it is
 * created as a disabled draft and enabled later. For a route, it starts from the route and
 * asks only who may sign in (the route's entry decides who sees it).
 */
export function NewAppView({
  kind,
  categories,
  customClientId,
  busy,
  error,
  back,
  onSubmit,
  onProgress,
  forRoute,
}: {
  kind: "bookmark" | "sso";
  categories: string[];
  /** Admins may name the OIDC client; members always get a generated one. */
  customClientId: boolean;
  busy: boolean;
  error: string;
  /** 取消 on the first step: back to the picker (the dialog keeps its frame). */
  back: () => void;
  onSubmit: (input: CreateApplicationInput, placement?: Placement) => Promise<boolean>;
  /** The step list and the current step, for the dialog's progress line. */
  onProgress?: (progress: { steps: string[]; current: number }) => void;
  forRoute?: RouteSsoDraft;
}) {
  const reduced = useReducedMotion();
  const flow = useFlowDialog();
  const formId = useId();
  const [type, setType] = useState<AppType>(kind === "sso" ? "OIDC" : "BOOKMARK");
  const [name, setName] = useState(forRoute?.name ?? "");
  const [slug, setSlug] = useState(forRoute?.slug ?? "");
  const [listed, setListed] = useState(true);
  const [after, setAfter] = useState<string | null>();
  const [category, setCategory] = useState(forRoute?.category ?? DEFAULT_CATEGORY);
  const [url, setUrl] = useState(forRoute?.url ?? "");
  const [description, setDescription] = useState("");
  const [clientId, setClientId] = useState("");
  const [sso, setSso] = useState<SsoSettings>(initialSettings("OIDC"));
  const [directoryRoles, setDirectoryRoles] = useState<string[]>(["member"]);
  const [roles, setRoles] = useState<string[]>(["member"]);
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);

  const sso_ = type === "OIDC" || type === "SAML";
  const steps: Step[] = [
    ...(sso_ ? [{ key: "type" as const, title: "協定" }] : []),
    { key: "basics", title: "名稱與網址" },
    ...(sso_
      ? [
          {
            key: "sso" as const,
            title: "接入設定",
            info: "建立後還能修改；只影響這個應用的登入。",
          },
        ]
      : []),
    {
      key: "access",
      title: forRoute ? "誰能登入" : type === "BOOKMARK" ? "誰看得到" : "存取",
      info: forRoute
        ? "入口只顯示自架服務；誰看得到在自架服務設定。"
        : "入口顯示與登入資格分開檢查。",
    },
    { key: "confirm", title: "檢查", info: "建立後是未啟用的草稿，確認後再啟用。" },
  ];
  const current = steps[Math.min(step, steps.length - 1)]!;
  useFlowProgress(
    onProgress,
    steps.map((item) => item.title),
    Math.min(step, steps.length - 1),
  );
  // Input the person has typed: closing or going back asks first (FlowDialog).
  const pristine =
    name === (forRoute?.name ?? "") &&
    slug === (forRoute?.slug ?? "") &&
    url === (forRoute?.url ?? "") &&
    description === "" &&
    clientId === "";
  useEffect(() => {
    flow?.setDirty(!pristine);
  }, [flow, pristine]);
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    flow?.scrollTop();
  };
  const blocked =
    (current.key === "basics" &&
      (!name.trim() || !/^[a-z][a-z0-9-]{2,63}$/.test(slug) || !category.trim() || !url.trim())) ||
    (current.key === "sso" && !settingsComplete(sso)) ||
    (current.key === "access" &&
      ((!forRoute && directoryRoles.length === 0) || (type !== "BOOKMARK" && roles.length === 0)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (current.key !== "confirm") return moveTo(step + 1);
    await onSubmit(
      {
        slug: slug.trim(),
        name: name.trim(),
        description: description.trim(),
        category: category.trim(),
        type,
        url: url.trim(),
        roles: type === "BOOKMARK" ? directoryRoles : roles,
        directoryRoles: forRoute ? roles : directoryRoles,
        ...(type === "OIDC" && customClientId && clientId.trim()
          ? { oidcClientId: clientId.trim() }
          : {}),
        ...(sso_ ? { protocolSettings: normalizedSettings(sso) } : {}),
      },
      forRoute ? undefined : { listed, ...(listed && after !== undefined ? { after } : {}) },
    );
  }

  return (
    <>
      <form id={formId} onSubmit={(event) => void submit(event)}>
        {current.info && <p className="mb-4 text-[13px] text-muted-foreground">{current.info}</p>}
        {/* Steps only enter (docs/UI-PATTERNS.md §5): a fast 下一步 never leaves a blank. */}
        <m.div
          key={current.key}
          initial={reduced ? false : { opacity: 0, x: direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {current.key === "type" && (
            <InsetGroup label="協定">
              <SelectRows
                name="app-type"
                value={type as SsoType}
                onChange={(next) => {
                  setType(next);
                  setSso(initialSettings(next));
                }}
                options={ssoTypes.map((value) => ({
                  value,
                  label: typeMeta[value].label,
                  detail: typeMeta[value].hint,
                  icon: typeMeta[value].icon,
                }))}
              />
            </InsetGroup>
          )}
          {current.key === "basics" && (
            <>
              <InsetGroup label="名稱與網址" footnote={urlInfo}>
                <FieldRow id="new-name" label="名稱">
                  <Input
                    id="new-name"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="例如：NAS"
                    className={insetControl}
                  />
                </FieldRow>
                <FieldRow
                  id="new-slug"
                  label={
                    <span>
                      識別碼
                      <InfoTip label="識別碼">
                        小寫英文字母開頭，接小寫字母、數字或連字號，3–64 字；建立後不能更改。
                      </InfoTip>
                    </span>
                  }
                >
                  <Input
                    id="new-slug"
                    required
                    maxLength={64}
                    autoCapitalize="off"
                    spellCheck={false}
                    value={slug}
                    onChange={(event) =>
                      setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))
                    }
                    placeholder="nas"
                    className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                  />
                </FieldRow>
                <FieldRow id="new-url" label="網址">
                  <Input
                    id="new-url"
                    required
                    type="url"
                    inputMode="url"
                    maxLength={2048}
                    placeholder="https://example.org"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                  />
                </FieldRow>
                <FieldRow id="new-description" label="說明" stacked>
                  <Textarea
                    id="new-description"
                    maxLength={500}
                    rows={2}
                    placeholder="選填"
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    className={textareaControl}
                  />
                </FieldRow>
              </InsetGroup>
              <CategoryRows
                id="new-category"
                value={category}
                categories={categories}
                onChange={(value) => {
                  setCategory(value);
                  setAfter(undefined);
                }}
              />
            </>
          )}
          {current.key === "sso" && (
            <>
              {type === "OIDC" && customClientId && (
                <InsetGroup label="Client ID" footnote="留空會自動產生；建立後不能更改。">
                  <FieldRow id="new-client" label="Client ID">
                    <Input
                      id="new-client"
                      maxLength={120}
                      placeholder="自動產生"
                      value={clientId}
                      onChange={(event) => setClientId(event.target.value)}
                      className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                    />
                  </FieldRow>
                </InsetGroup>
              )}
              <SsoSettingsForm
                value={sso}
                onChange={setSso}
                disabled={busy}
                redirectPlaceholder={forRoute?.redirectPlaceholder}
              />
            </>
          )}
          {current.key === "access" && (
            <>
              {!forRoute && (
                <>
                  <InsetGroup label="列表顯示">
                    <ToggleRow label="顯示於我的應用" checked={listed} onChange={setListed} />
                  </InsetGroup>
                  {listed && (
                    <DirectoryPosition
                      target={newEntry(category)}
                      after={after}
                      onChange={setAfter}
                    />
                  )}
                  <InsetGroup caption="誰看得到">
                    <RoleRows
                      name="new-directory-roles"
                      value={directoryRoles}
                      onChange={setDirectoryRoles}
                    />
                  </InsetGroup>
                </>
              )}
              {type !== "BOOKMARK" && (
                <InsetGroup caption="誰能登入">
                  <RoleRows name="new-roles" value={roles} onChange={setRoles} />
                </InsetGroup>
              )}
            </>
          )}
          {current.key === "confirm" && (
            <InsetGroup label="檢查">
              {(
                [
                  ["類型", typeMeta[type].label],
                  ["名稱", name.trim()],
                  ["識別碼", slug],
                  ["類別", category.trim()],
                  ["網址", url.trim()],
                  ...(forRoute ? [] : [["看得到", listed ? roleText(directoryRoles) : "不顯示"]]),
                  ...(type === "BOOKMARK" ? [] : [["能登入", roleText(roles)]]),
                ] as [string, string][]
              ).map(([label, value]) => (
                <Row key={label} label={label} value={value} />
              ))}
            </InsetGroup>
          )}
        </m.div>
      </form>
      <FlowActions
        formId={formId}
        label={current.key === "confirm" ? (forRoute ? "建立並附加" : "建立草稿") : "下一步"}
        busy={busy}
        disabled={blocked}
        error={error}
        secondary={{
          label: step === 0 ? "取消" : "上一步",
          onClick: () => (step === 0 ? (flow ? flow.leave(back) : back()) : moveTo(step - 1)),
        }}
      />
    </>
  );
}

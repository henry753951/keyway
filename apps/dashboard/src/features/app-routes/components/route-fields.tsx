import { HostCheck } from "./host-check";
import { DEFAULT_CATEGORY, sortCategories } from "@/lib/application-category";
import { Globe, Network } from "lucide-react";
import { effectiveHost, parentOf, type RouteZone, type routeSuffixes } from "../client";
import { CategoryField } from "@/components/category-field";
import { FieldRow, InsetGroup, insetControl, Row, ToggleRow } from "@/components/inset-group";
import { cn } from "@/lib/utils";
import { policyOf, type AppRouteInput, type RouteAccess, type UpstreamNetwork } from "../client";
import type { RouteSection } from "../lib/sub-path";
import { CheckRows, ChoiceRows, InsetSelect } from "@/components/choice-rows";
import { accessOptions, type Role } from "./shared";

/** The form state: the API input, with the allowlist as typed (one entry per line). */
/**
 * A route being edited. `access` is the single value the new-route flow offers (免登入, any
 * account, roles); the server maps it onto the route's policy. Existing routes change their
 * policy on the 存取 pages instead.
 */
export type Draft = Omit<AppRouteInput, "sourceAllowlist" | "accessPolicy"> & {
  namespace?: string;
  allowlistText: string;
  access: RouteAccess;
};

export const toInput = (draft: Draft): AppRouteInput => {
  const { allowlistText, access, namespace: _namespace, ...rest } = draft;
  return {
    ...rest,
    accessPolicy: policyOf(access),
    sourceAllowlist: allowlistText
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  };
};

type Props = {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  suffixes: ReturnType<typeof routeSuffixes>;
  roles: Role[];
  networks: UpstreamNetwork[];
  allowAnyUpstream: boolean;
  wanConfigured?: boolean;
  wanAddress?: string | null;
  /** The shared category list (see getAppCategories). */
  categories?: string[];
  /** Inside a sheet: groups are always rounded, never edge to edge. */
  inset?: boolean;
  /**
   * Custom hosts (see the server's `customHosts`): `allowed` is what an administrator may pick
   * (empty for members), `taken` what other routes already use.
   */
  hosts?: { routeId?: string; allowed: string[]; taken: string[] };
};

const mono = "font-mono";
/** A multi-line text inside a stacked FieldRow: no frame, the row is the field. */
const insetText =
  "block min-h-28 w-full resize-none border-0 bg-transparent p-0 pb-2 text-[15px] outline-none placeholder:text-muted-foreground/70";

/** Name and address: the first step of a new route. */
export function GeneralFields(props: Props) {
  const { draft, set, inset } = props;
  return (
    <>
      <InsetGroup label="名稱與網址" inset={inset} footnote="名稱也顯示在入口。">
        <FieldRow id="route-name" label="名稱">
          <input
            id="route-name"
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
            required
            maxLength={120}
            placeholder="Jupyter"
            className={insetControl}
          />
        </FieldRow>
        <HostRow {...props} />
      </InsetGroup>
      <ZoneRows {...props} />
      {(!draft.zone || draft.zone === "LAB") && <HostChoice {...props} />}
    </>
  );
}

/**
 * The custom host choice: an administrator picks the default address or one of the operator's
 * hosts that no other route uses (a host already in use is not offered). Anyone else only sees
 * the custom host that is set, read-only. Nothing shows when there is no custom host to show.
 */
function HostChoice({ draft, set, suffixes, hosts, inset, wanAddress }: Props) {
  const own = draft.customHost ?? null;
  const allowed = hosts?.allowed ?? [];
  const offered = allowed.filter((host) => host === own || !(hosts?.taken ?? []).includes(host));
  const label = draft.hostnameLabel || "網址";
  const served = effectiveHost({ ...draft, hostnameLabel: label }, suffixes);
  if (offered.length > 0)
    return (
      <InsetGroup caption="自訂網址" inset={inset} footnote={`服務實際使用的網址是 ${served}。`}>
        <ChoiceRows
          name="route-custom-host"
          value={own ?? ""}
          onChange={(value) => set({ customHost: value || null })}
          options={[
            {
              value: "",
              label: `${label}.${parentOf(suffixes, draft)}`,
              hint: "預設網址",
              icon: Globe,
            },
            ...offered.map((host) => ({ value: host, label: host, hint: "自訂網址", icon: Globe })),
          ]}
        />
        {own && wanAddress && <HostCheck key={own} host={own} routeId={hosts?.routeId} />}
      </InsetGroup>
    );
  if (own)
    return (
      <InsetGroup caption="自訂網址" inset={inset} footnote="由管理員設定，成員不能更改。">
        <Row label="網址" value={<span className="font-mono">{own}</span>} />
      </InsetGroup>
    );
  return null;
}

export function ZoneRows({ draft, set, suffixes }: Props) {
  if (!suffixes.zonesEnabled || !suffixes.zonesAllowed) return null;
  const zone: RouteZone = draft.zone ?? "MEMBER";
  const label = draft.hostnameLabel || "名稱";
  const at = (next: RouteZone) =>
    `${label}.${parentOf(suffixes, { ...draft, zone: next, namespace: draft.namespace })}`;
  return (
    <InsetGroup
      caption="歸屬"
      info="個人服務放在負責人的帳號底下；共享應用與管理服務只有管理員能設定。管理服務一律經公開入口並需登入。"
    >
      <ChoiceRows
        name="route-zone"
        value={zone}
        onChange={(value) => {
          const next = value as RouteZone;
          set({
            zone: next,
            customHost: null,
            ...(next === "INFRA"
              ? { ingress: "WAN" as const, ...(draft.access === "PUBLIC" ? { access: "SSO" } : {}) }
              : {}),
          });
        }}
        options={[
          { value: "MEMBER", label: "個人服務", hint: at("MEMBER") },
          { value: "LAB", label: "共享應用", hint: at("LAB") },
          ...(suffixes.infra || zone === "INFRA"
            ? [{ value: "INFRA", label: "管理服務", hint: at("INFRA") }]
            : []),
        ]}
      />
    </InsetGroup>
  );
}

function HostRow({ draft, set, suffixes }: Props) {
  // The address follows the entrance: public under one wildcard, internal under another.
  const suffix = parentOf(suffixes, draft);
  return (
    <FieldRow id="route-host" label="網址" stacked>
      <div className="flex min-h-9 items-center gap-0.5 font-mono">
        <input
          id="route-host"
          value={draft.hostnameLabel}
          onChange={(event) =>
            set({ hostnameLabel: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })
          }
          required
          maxLength={63}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="notebook"
          className={cn(
            insetControl,
            "h-9 w-auto max-w-[70%] min-w-[5ch] flex-none field-sizing-content",
          )}
        />
        <span className="min-w-0 truncate text-[15px] text-muted-foreground">.{suffix}</span>
      </div>
    </FieldRow>
  );
}

/** The address alone, edited from a route's 概覽. */
export function HostFields(props: Props) {
  const { draft } = props;
  return (
    <>
      <InsetGroup
        label="網址"
        inset={props.inset}
        footnote="小寫英數與連字號；舊網址會立即停止運作。"
      >
        <HostRow {...props} />
      </InsetGroup>
      <ZoneRows {...props} />
      {(!draft.zone || draft.zone === "LAB") && <HostChoice {...props} />}
    </>
  );
}

export function IngressFields({
  draft,
  set,
  wanConfigured = false,
  wanAddress = null,
  inset,
}: Pick<Props, "draft" | "set" | "wanConfigured" | "wanAddress" | "inset">) {
  if (draft.zone === "INFRA")
    return (
      <InsetGroup caption="入口">
        <Row label="管理服務" value="公開網路（WAN）" />
      </InsetGroup>
    );
  return (
    <div>
      <InsetGroup
        caption="入口"
        inset={inset}
        info="從哪裡可以連到這個網址；誰能登入另外設定。"
        footnote={
          draft.ingress !== "WAN"
            ? undefined
            : wanConfigured
              ? `WAN 位址 ${wanAddress}，不會自動修改 DNS 或防火牆。`
              : `WAN 入口尚未啟用${wanAddress ? `（預計使用 ${wanAddress}）` : ""}，自架服務會在啟用後生效。`
        }
      >
        <ChoiceRows
          name="route-ingress"
          value={draft.ingress ?? "WAN"}
          onChange={(ingress) => set({ ingress })}
          options={[
            { value: "WAN", label: "公開網路（WAN）", hint: "從校外直接連入", icon: Globe },
            { value: "INTERNAL", label: "內網／VPN", hint: "內部網路或 VPN", icon: Network },
          ]}
        />
      </InsetGroup>
    </div>
  );
}

const ipv4 = (text: string) => {
  const parts = text.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255))
    return null;
  return parts.reduce((total, part) => total * 256 + Number(part), 0);
};
/** False when an IPv4 address lies outside every approved IPv4 network (IPv6 left to the server). */
function inNetworks(host: string, networks: UpstreamNetwork[]) {
  const address = ipv4(host);
  if (address === null) return true;
  return networks.some((network) => {
    const [base = "", bits = ""] = network.cidr.split("/");
    const start = ipv4(base);
    if (start === null) return false;
    const size = 2 ** (32 - Number(bits));
    return address >= start && address < start + size;
  });
}

type Address = NonNullable<Draft["upstream"]>;
const emptyAddress: Address = { scheme: "http", host: "", port: 80, insecure: false };

/** The route's target: a fixed address inside the forwardable networks. */
export function TargetFields(props: Props) {
  return <AddressFields {...props} upstream={props.draft.upstream ?? emptyAddress} />;
}

function AddressFields({
  set,
  networks,
  allowAnyUpstream,
  upstream,
  inset,
}: Props & { upstream: Address }) {
  const setUpstream = (patch: Partial<Address>) => set({ upstream: { ...upstream, ...patch } });
  const outside = !allowAnyUpstream && !inNetworks(upstream.host, networks);
  const allowed = networks.map((network) => network.cidr).join("、") || "尚未設定";
  // The reach point sits under the group (what this service can be reached through); the
  // mechanism behind it is in ⓘ.
  return (
    <InsetGroup
      caption="位址"
      inset={inset}
      info={
        allowAnyUpstream
          ? "可直接填 IPv4 或 IPv6；本機、metadata、Kubernetes API、控制節點、入口 VIP 與封鎖位址仍禁止。入口一律 HTTPS；選 HTTP 時到目的服務不加密。"
          : "只接受 IP，避免 DNS 被改指向別處。入口一律 HTTPS；選 HTTP 時到目的服務不加密。"
      }
      footnote={
        allowAnyUpstream
          ? "自架服務能連到任何 IP。"
          : `自架服務只能連到核准網段裡的 IP：${allowed}。`
      }
    >
      <FieldRow id="route-scheme" label="協定">
        <InsetSelect
          id="route-scheme"
          value={upstream.scheme}
          onChange={(event) => {
            const scheme = event.target.value as Address["scheme"];
            setUpstream({ scheme, insecure: scheme === "https" && upstream.insecure });
          }}
        >
          <option value="http">HTTP</option>
          <option value="https">HTTPS</option>
        </InsetSelect>
      </FieldRow>
      <FieldRow
        id="route-ip"
        label="IP 位址"
        hint={
          outside ? (
            <span className="text-destructive">不在可轉送網段（{allowed}）</span>
          ) : undefined
        }
      >
        <input
          id="route-ip"
          value={upstream.host}
          onChange={(event) => setUpstream({ host: event.target.value.trim() })}
          required
          inputMode="text"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="10.0.50.20"
          aria-invalid={outside}
          className={cn(insetControl, mono)}
        />
      </FieldRow>
      <FieldRow id="route-port" label="連接埠">
        <input
          id="route-port"
          type="number"
          inputMode="numeric"
          min={1}
          max={65535}
          value={upstream.port}
          onChange={(event) => setUpstream({ port: Number(event.target.value) })}
          required
          className={cn(insetControl, mono)}
        />
      </FieldRow>
      {upstream.scheme === "https" && (
        <ToggleRow
          label="接受自簽憑證"
          checked={upstream.insecure}
          onChange={(insecure) => setUpstream({ insecure })}
        />
      )}
    </InsetGroup>
  );
}

const roleOptions = (roles: Role[]) => roles.map((role) => ({ key: role.key, label: role.label }));

export function AccessFields({ draft, set, roles, inset }: Props) {
  return (
    <>
      <InsetGroup
        label="誰可以開啟"
        inset={inset}
        footnote={
          draft.access === "PUBLIC" ? (
            <span className="text-warning">任何人都能開啟，請確認服務本身有保護。</span>
          ) : undefined
        }
      >
        <ChoiceRows
          name="route-access"
          value={draft.access}
          onChange={(access) => set({ access })}
          options={accessOptions
            .filter((item) => draft.zone !== "INFRA" || item.value !== "PUBLIC")
            .map(({ value, label, hint, icon }) => ({
              value,
              label,
              hint,
              icon,
            }))}
        />
      </InsetGroup>
      {draft.access === "SSO_ROLES" && (
        <InsetGroup
          caption="可開啟的角色"
          inset={inset}
          info="至少選一個。角色在「成員」指派，改動立即生效。"
        >
          <CheckRows
            options={roleOptions(roles)}
            value={draft.accessRoles}
            onChange={(accessRoles) => set({ accessRoles })}
          />
        </InsetGroup>
      )}
    </>
  );
}

export function AllowlistFields({ draft, set, inset }: Props) {
  return (
    <InsetGroup
      caption="來源 IP 限制"
      inset={inset}
      info="每行一個 IP 或 CIDR，例如 203.0.113.0/24。其他來源會看到 403。"
      footnote="留空不限制。"
    >
      <FieldRow id="route-allowlist" label="允許的來源" stacked>
        <textarea
          id="route-allowlist"
          value={draft.allowlistText}
          onChange={(event) => set({ allowlistText: event.target.value })}
          rows={5}
          spellCheck={false}
          autoCapitalize="off"
          placeholder={"198.51.100.0/24\n203.0.113.7"}
          className={cn(insetText, mono)}
        />
      </FieldRow>
    </InsetGroup>
  );
}

export function ListingFields({ draft, set, roles, categories = [], inset }: Props) {
  const choices = sortCategories([DEFAULT_CATEGORY, ...categories]);
  return (
    <>
      <InsetGroup label="入口" inset={inset}>
        <ToggleRow
          label="顯示在入口"
          checked={draft.listed}
          onChange={(listed) => set({ listed })}
        />
      </InsetGroup>
      {draft.listed && (
        <InsetGroup
          caption="誰在入口看得到"
          inset={inset}
          info="只決定入口列表的可見性，不影響誰能開啟。"
        >
          <CheckRows
            options={roleOptions(roles)}
            value={draft.directoryRoles}
            onChange={(directoryRoles) => set({ directoryRoles })}
          />
        </InsetGroup>
      )}
      {draft.listed && (
        <CategoryField
          id="route-category"
          value={draft.category ?? ""}
          categories={choices}
          onChange={(category) => set({ category })}
        />
      )}
    </>
  );
}

export const sectionMeta: Record<
  RouteSection,
  {
    title: string;
    info: string;
    Fields: (props: Props) => React.ReactNode;
    keys: (keyof AppRouteInput)[];
  }
> = {
  general: {
    title: "網址",
    info: "改網址後，舊網址會立即停止運作。",
    Fields: HostFields,
    keys: ["hostnameLabel", "customHost", "zone"],
  },
  ingress: {
    title: "入口",
    info: "內網／VPN 或 WAN 直連；與登入權限分開。",
    Fields: IngressFields,
    keys: ["ingress"],
  },
  target: {
    title: "目的服務",
    info: "請求會轉給這個服務。IP 位址會先從閘道測試連線。",
    Fields: TargetFields,
    keys: ["upstream"],
  },
  allowlist: {
    title: "來源 IP 限制",
    info: "只允許特定網路連入，例如只限公司內網。",
    Fields: AllowlistFields,
    keys: ["sourceAllowlist"],
  },
};

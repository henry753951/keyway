import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type AppRoute = components["schemas"]["AppRoute"];
export type AccessPolicy = AppRoute["accessPolicy"];
export type RouteRule = AppRoute["rules"][number];
export type AppRouteInput = components["schemas"]["AppRouteInput"];
export type AppRoutesOverview = components["schemas"]["AppRoutesOverview"];
export type UpstreamNetwork = components["schemas"]["UpstreamNetwork"];
export type NetworkDeletion = components["schemas"]["UpstreamNetworkDeletion"];
export type GatewaySync = components["schemas"]["GatewaySync"];
export type ChangeReceipt = components["schemas"]["RouteChangeReceipt"];
export type RouteSnapshot = NonNullable<components["schemas"]["AppRouteSnapshot"]>;
export type RouteRevision = components["schemas"]["AppRouteRevision"];

/**
 * Who may open a route, in one word: 免登入, any account, or the route's roles. The API keeps
 * only the policy; this is the dashboard's summary of it (and the new-route flow's choice).
 */
export type RouteAccess = "PUBLIC" | "SSO" | "SSO_ROLES";
export const accessOf = (policy: AccessPolicy): RouteAccess =>
  policy.mode === "PUBLIC"
    ? "PUBLIC"
    : policy.members.enabled && policy.members.rolesOnly
      ? "SSO_ROLES"
      : "SSO";
export const policyOf = (access: RouteAccess): AccessPolicy => ({
  mode: access === "PUBLIC" ? "PUBLIC" : "SIGN_IN",
  members: { enabled: true, rolesOnly: access === "SSO_ROLES" },
  externals: { enabled: false },
});
/** A saved route and what the gateways must hold for the change to be in effect. */
export type SavedRoute = { route: AppRoute; receipt: ChangeReceipt };
export type RuleMode = RouteRule["mode"];
export const ruleMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

const parseSync = parseAs(schemas.GatewaySync);
const parseNetwork = parseAs(schemas.UpstreamNetwork);
const parseSaved = (value: unknown): SavedRoute => {
  const { receipt, ...route } = parseAs(schemas.AppRouteChanged)(value);
  return { route, receipt };
};

export async function loadAppRoutes(signal: AbortSignal): Promise<AppRoutesOverview> {
  return parseAs(schemas.AppRoutesOverview)(await request("/admin/app-routes", { signal }));
}

/**
 * Waits (up to 20 s) for the gateways' status to differ from `since`; null when nothing changed.
 * Without `since` it answers at once.
 */
export async function waitGatewaySync(
  since: string | null,
  signal: AbortSignal,
): Promise<GatewaySync | null> {
  const query = since ? `?since=${encodeURIComponent(since)}` : "";
  const data = await request(`/admin/app-routes/sync${query}`, { signal });
  return data === undefined ? null : parseSync(data);
}

/** Every change takes effect when it is saved; the receipt says what "in effect" means. */
export async function createAppRoute(input: AppRouteInput): Promise<SavedRoute> {
  return parseSaved(await request("/admin/app-routes", jsonBody("POST", input)));
}

export async function updateAppRoute(
  id: string,
  expectedRevision: number,
  changes: Partial<AppRouteInput>,
): Promise<SavedRoute> {
  return parseSaved(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}`,
      jsonBody("PATCH", { expectedRevision, ...changes }),
    ),
  );
}

/** 復原 and 還原成這個版本: the fields changed after `toRevision` go back, as a new change. */
export async function revertAppRoute(
  id: string,
  toRevision: number,
  expectedRevision: number,
): Promise<SavedRoute> {
  return parseSaved(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/revert`,
      jsonBody("POST", { toRevision, expectedRevision }),
    ),
  );
}

export async function loadRouteHistory(
  id: string,
  signal: AbortSignal,
  cursor?: number,
): Promise<{ revisions: RouteRevision[]; nextCursor: number | null }> {
  return parseAs(schemas.AppRouteHistory)(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/history${cursor ? `?cursor=${cursor}` : ""}`,
      { signal },
    ),
  );
}

export type ProbeResult = {
  status: "ok" | "failed" | "unknown";
  /** Why it failed, in plain words; null when it worked or nothing could be checked. */
  reason: string | null;
};

const tcpReasons: Record<string, string> = {
  timeout: "TCP 逾時",
  refused: "連線被拒絕",
  unreachable: "無法連到這個位址",
  error: "閘道無法連線",
};

/**
 * Asks every online gateway to connect to an upstream and waits up to `timeoutMs`. "unknown" when nothing could answer: no gateway online, the
 * probe limit, or the check itself failed; a save is never blocked by it.
 */
export async function probeUpstream(
  upstream: NonNullable<AppRoute["upstream"]>,
  timeoutMs = 8_000,
): Promise<ProbeResult> {
  try {
    const { id } = parseAs(schemas.GatewayProbeAccepted)(
      await request("/admin/app-routes/probe", {
        ...jsonBody("POST", { ...upstream, path: "/" }),
        invalidate: false,
      }),
    );
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const probe = parseAs(schemas.GatewayProbe)(
        await request(`/admin/app-routes/probe/${encodeURIComponent(id)}`),
      );
      const results = probe.results;
      if (probe.status !== "pending" || Date.now() > deadline) {
        if (!results.length) return { status: "unknown", reason: null };
        if (results.some((result) => result.tcp === "ok" && result.tls !== "invalid"))
          return { status: "ok", reason: null };
        const first = results[0]!;
        return {
          status: "failed",
          reason:
            first.tcp === "ok" && first.tls === "invalid"
              ? "TLS 憑證不受信任"
              : (tcpReasons[first.tcp] ?? "無法連線"),
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } catch {
    return { status: "unknown", reason: null };
  }
}

/** Deletes the route and its entry; a linked sign-in app stays unless `deleteSso`. Deleting takes effect at once; `removalPending` means the configuration is still being retried. */
export async function deleteAppRoute(
  id: string,
  deleteSso = false,
): Promise<{ removalPending: boolean }> {
  const { removalPending } = parseAs(schemas.RouteDeleted)(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/delete`,
      jsonBody("POST", { deleteSso }),
    ),
  );
  return { removalPending };
}

/** Makes an OIDC/SAML app the route's sign-in; the two become one entry. */
export async function linkRouteSso(routeId: string, applicationId: string): Promise<void> {
  await request(
    `/admin/app-routes/${encodeURIComponent(routeId)}/sso`,
    jsonBody("POST", { applicationId }),
  );
}

export async function unlinkRouteSso(routeId: string): Promise<void> {
  await request(
    `/admin/app-routes/${encodeURIComponent(routeId)}/sso/unlink`,
    jsonBody("POST", {}),
  );
}

export async function addUpstreamNetwork(cidr: string, label: string): Promise<UpstreamNetwork> {
  return parseNetwork(
    await request("/admin/app-routes/networks", jsonBody("POST", { cidr, label })),
  );
}

/** What removing a network changes; nothing changes yet. */
export async function upstreamNetworkDeletion(id: string): Promise<NetworkDeletion> {
  return parseAs(schemas.UpstreamNetworkDeletion)(
    await request(`/admin/app-routes/networks/${encodeURIComponent(id)}/deletion`),
  );
}

/** Never refused while routes use it: those the preview listed stop being served. */
export async function deleteUpstreamNetwork(id: string): Promise<void> {
  await request(
    `/admin/app-routes/networks/${encodeURIComponent(id)}/delete`,
    jsonBody("POST", {}),
  );
}

/** What each server refusal means for the person editing. */
export const routeErrors: Record<string, string> = {
  zone_admin_only: "只有管理員能更改分區。",
  zone_needs_owner: "請先指定個人負責人。",
  zone_custom_host: "自訂網址只能用於共享應用。",
  infra_sign_in_required: "管理服務須啟用成員登入，且不得開放訪客或免登入路徑。",
  infra_owner_admin_only: "管理服務只能由管理員負責。",
  infra_unavailable: "尚未設定管理網域。",
  label_is_prefix: "名稱與個人網址重複。",
  zones_disabled: "未啟用網域分區。",
  invalid_hostname: "網址名稱只能用小寫英數與連字號，且不能以連字號開頭或結尾。",
  reserved_hostname: "這個名稱保留給登入或管理用途，請換一個。",
  not_ip: "目的地請填 IP 位址（不接受主機名稱，避免 DNS 被改指向其他地方）。",
  blocked_target:
    "這個 IP 屬於禁止轉送的範圍（本機、metadata、政策限制的叢集位址、控制節點、入口 VIP、本代理或管理員封鎖的位址）。",
  network_not_approved: "這個 IP 不在可轉送網段內，請先新增網段或確認位址。",
  invalid_source_allowlist: "來源 IP 白名單有無法辨識的內容；每行一個 IP 或 CIDR。",
  custom_host_admin_only: "只有管理員能設定自訂網址。",
  custom_host_not_allowed: "這個網址不在伺服器允許的自訂網址清單裡，請聯絡管理員。",
  roles_required: "限定角色時至少要選一個角色。",
  audience_required: "需要登入時，請開啟成員或外部人員登入。",
  unknown_role: "選了不存在的角色，請重新整理後再試。",
  hostname_exists: "這個網址已被其他自架服務使用。",
  route_revision_conflict: "這個自架服務剛被其他人修改了同一項設定，請重新整理後再編輯。",
  revision_not_found: "這個版本已不在變更紀錄裡。",
  network_blocked:
    "這個網段完全落在禁止轉送的範圍，請確認 CIDR；本機、metadata、控制端點與入口 VIP 仍禁止。",
  invalid_cidr: "網段格式不正確，例如 10.0.0.0/16（網段位址不能帶主機位元）。",
  network_exists: "這個網段已經在清單中。",
  gateway_not_configured: "伺服器尚未完成自架服務設定（網域、簽章金鑰或 agent token）。",
  gateway_config_invalid: "這項變更會讓閘道設定無法通過檢查，沒有儲存。請確認目的服務與來源限制。",
  invalid_rule:
    "路徑要以 / 開頭，只能用英數與 . _ ~ @ : + -，不能含 . 或 .. 片段，也不能是 /_keyway。",
  duplicate_rule: "有兩條規則的路徑與方法相同。",
  sso_type_mismatch: "只能附加 OIDC 或 SAML 的單一登入應用。",
  sso_owned_by_route: "這是另一個自架服務自己的應用，不能當成單一登入附加。",
  reserved_application: "內建應用（NAS 與 Keyway）的登入不能附加到自架服務。",
  sso_already_linked: "這個單一登入已經附加在另一個自架服務上。",
  route_has_sso: "這個自架服務已經有單一登入，先解除再換。",
  sso_not_manageable: "附加的單一登入不是你管理的，只能刪除自架服務並保留它。",
  invalid_token_header:
    "自訂標頭需以 X- 開頭，例如 X-Api-Key（不能用 X-Forwarded-、X-Auth-Request-、X-Keyway-）。",
};

export type RouteZone = "LAB" | "INFRA" | "MEMBER";
type Names = {
  wan: string;
  internal: string;
  infra?: string | null;
  namespace?: string;
  zonesAllowed?: boolean;
  zonesEnabled?: boolean;
};
export function routeSuffixes(
  data: Pick<AppRoutesOverview, "suffix" | "internalSuffix"> &
    Partial<Pick<AppRoutesOverview, "zonesEnabled" | "infraSuffix" | "namespace" | "zonesAllowed">>,
): Names {
  const wan = data.suffix ?? "apps.example.com";
  return {
    wan,
    internal: data.internalSuffix ?? wan,
    ...(data.zonesEnabled && {
      zonesEnabled: true,
      infra: data.infraSuffix ?? null,
      namespace: data.namespace ?? "",
      zonesAllowed: !!data.zonesAllowed,
    }),
  };
}
export const suffixOf = (suffixes: Names, ingress: "WAN" | "INTERNAL" | undefined) =>
  ingress === "WAN" ? suffixes.wan : suffixes.internal;
type Address = {
  ingress?: "WAN" | "INTERNAL" | undefined;
  zone?: RouteZone | undefined;
  namespace?: string | undefined;
  customHost?: string | null | undefined;
};
export function parentOf(suffixes: Names, route: Address) {
  if (route.zone === "INFRA") return suffixes.infra ?? "";
  const base = suffixOf(suffixes, route.ingress);
  if (route.zone !== "MEMBER") return base;
  const prefix = route.namespace || suffixes.namespace;
  return prefix && suffixes.zonesEnabled ? `${prefix}.${base}` : "";
}
export const effectiveHost = (route: Address & { hostnameLabel: string }, suffixes: Names) => {
  const suffix = parentOf(suffixes, route);
  if (!suffix) return "";
  if (route.zone === "MEMBER" || route.zone === "INFRA")
    return route.customHost ? "" : `${route.hostnameLabel}.${suffix}`;
  return route.customHost ?? `${route.hostnameLabel}.${suffix}`;
};
export const takenCustomHosts = (routes: readonly AppRoute[], except?: string) =>
  routes.flatMap((route) => (route.id !== except && route.customHost ? [route.customHost] : []));

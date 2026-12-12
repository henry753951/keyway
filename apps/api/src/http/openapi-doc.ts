import type { OpenAPIHono } from "@hono/zod-openapi";
import {
  API_SCOPES,
  CALLER_LABELS,
  describeLimit,
  LIMITS,
  POLICIES,
  SCOPE_LABELS,
  TAGS,
  type Caller,
  type Policy,
} from "../lib/api-policy.ts";
import { sessionCookieName } from "../lib/security.ts";

type Operation = {
  tags?: string[];
  description?: string;
  security?: Record<string, string[]>[];
  responses?: Record<string, unknown>;
  [key: string]: unknown;
};
export type ApiDocument = {
  openapi: string;
  info: Record<string, unknown>;
  paths?: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, unknown>; [key: string]: unknown };
  tags?: unknown[];
  [key: string]: unknown;
};

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

const INTRO = `Keyway 的 HTTP API。所有路徑都在 \`/api/v1\` 之下，回應是 JSON。

## 呼叫方式

| 方式 | 適合 | 怎麼帶 |
|---|---|---|
| 瀏覽器 | Keyway 自己的頁面 | 登入後的 session cookie；寫入需同源 |
| API 權杖 | 自己寫的腳本 | 在「帳號安全 › 權杖」建立的 \`kwp_…\`，以 \`Authorization: Bearer kwp_…\` 帶上；只能呼叫標有該 scope 的操作，永遠沒有管理員權限 |
| 服務權杖 | 自架服務讀應用目錄 | 路由的服務權杖 \`kwy_…\`（DIRECTORY） |

每個操作的說明最後一行寫著它接受哪些方式、需要哪個 scope 與它的限流。API 權杖呼叫未列出 scope 的操作會得到 \`403 api_token_not_allowed\`，缺 scope 得到 \`403 insufficient_scope\`，權杖無效或已撤銷得到 \`401 invalid_token\`。

## 限流

只有會寄信或發通知的操作有限流（公告、邀請、登入驗證碼，以及會通知當事人的管理操作），其他操作不限次數。各操作的限額寫在它的說明裡，由所有副本共用計算。

被限流時回應 \`429\`，標頭 \`Retry-After\`（秒），內容至少有 \`{ "error": "rate_limited", "retryAfter": 秒 }\`。

## API 權杖的 scope

${API_SCOPES.map((scope) => `- \`${scope}\`：${SCOPE_LABELS[scope].label}（${SCOPE_LABELS[scope].detail}）`).join("\n")}
`;

const securitySchemes = (origin: string) =>
  ({
    keywaySession: {
      type: "apiKey",
      in: "cookie",
      name: sessionCookieName(origin),
      description: "Keyway 的登入 cookie（瀏覽器）。",
    },
    apiToken: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "kwp_…",
      description: "個人 API 權杖，在「帳號安全 › 權杖」建立。",
    },
    routeServiceToken: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "kwy_…",
      description: "路由的服務權杖（DIRECTORY）。",
    },
  }) as const;

const RATE_LIMITED = {
  description: "被限流：等 `Retry-After` 秒後再試。",
  headers: {
    "Retry-After": { description: "幾秒後可以再試。", schema: { type: "integer", minimum: 1 } },
  },
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          error: { type: "string", example: "rate_limited" },
          retryAfter: { type: "integer", minimum: 1 },
        },
        required: ["error", "retryAfter"],
      },
    },
  },
};

function security(policy: Policy): Record<string, string[]>[] {
  const out: Record<string, string[]>[] = [];
  const has = (caller: Caller) => policy.callers.includes(caller);
  if (has("browser")) out.push({ keywaySession: [] });
  if (has("api_token") && policy.scope) out.push({ apiToken: [policy.scope] });
  if (has("route_token")) out.push({ routeServiceToken: [] });
  if (has("anyone")) out.push({});
  return out;
}

function summaryLine(policy: Policy): string {
  const callers = policy.callers
    .map((caller) =>
      caller === "api_token" && policy.scope
        ? `API 權杖（\`${policy.scope}\`）`
        : CALLER_LABELS[caller],
    )
    .join("、");
  const limits = (policy.limits ?? []).map((name) => describeLimit(LIMITS[name]));
  return `**呼叫方式**：${callers}　**限流**：${limits.length ? limits.join("；") : "不限"}`;
}

/**
 * The OpenAPI document, written from the policy table: tags in order, who may call each
 * operation (security), its scope and limits, and 429 answers. `publicOnly` leaves out internal
 * operations and the schemas only they use (the served document and /api/docs); the full one
 * feeds the dashboard's generated types.
 */
export function apiDocument(app: OpenAPIHono, origin: string, publicOnly: boolean): ApiDocument {
  const document = app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "Keyway API", version: "1.0.0", description: INTRO },
  }) as unknown as ApiDocument;
  const paths = document.paths ?? {};
  for (const [path, item] of Object.entries(paths)) {
    for (const method of METHODS) {
      const operation = item[method] as Operation | undefined;
      if (!operation) continue;
      const policy = POLICIES[`${method.toUpperCase()} ${path}`];
      if (!policy || (publicOnly && policy.internal)) {
        if (publicOnly) delete item[method];
        else operation.tags = ["內部"];
        continue;
      }
      operation.tags = [policy.tag];
      operation.security = security(policy);
      operation["x-keyway-callers"] = policy.callers;
      if (policy.scope) operation["x-keyway-scope"] = policy.scope;
      if (policy.limits?.length)
        operation["x-keyway-rate-limits"] = policy.limits.map((name) => ({
          name: LIMITS[name].name,
          limit: LIMITS[name].limit,
          windowSeconds: LIMITS[name].windowMs / 1000,
          per: LIMITS[name].key,
        }));
      const line = summaryLine(policy);
      operation.description = operation.description ? `${operation.description}\n\n${line}` : line;
      if (policy.limits?.length)
        operation.responses = { ...operation.responses, 429: RATE_LIMITED };
    }
    if (!METHODS.some((method) => item[method])) delete paths[path];
  }
  const usedTags = new Set(
    Object.values(paths).flatMap((item) =>
      METHODS.flatMap((method) => (item[method] as Operation | undefined)?.tags ?? []),
    ),
  );
  document.tags = TAGS.filter((tag) => usedTags.has(tag.name)).map((tag) => ({ ...tag }));
  document.servers = [{ url: origin }];
  document.components = { ...document.components, securitySchemes: securitySchemes(origin) };
  if (publicOnly) pruneSchemas(document);
  return document;
}

/** Drops component schemas no remaining operation reaches (directly or through other schemas). */
function pruneSchemas(document: ApiDocument) {
  const schemas = document.components?.schemas;
  if (!schemas) return;
  const reached = new Set<string>();
  const queue: unknown[] = [document.paths];
  while (queue.length) {
    const node = queue.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") {
        const name = value.replace("#/components/schemas/", "");
        if (!reached.has(name) && name in schemas) {
          reached.add(name);
          queue.push(schemas[name]);
        }
      } else queue.push(value);
    }
  }
  for (const name of Object.keys(schemas)) if (!reached.has(name)) delete schemas[name];
}

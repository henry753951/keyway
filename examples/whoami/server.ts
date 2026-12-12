import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import {
  copyScript,
  IDENTITY_HEADER_NAMES,
  renderPage,
  stylesheet,
  type PageInput,
} from "./page.ts";
import { KeySet, verifyIdentity } from "./verify.ts";

/**
 * whoami: a demo upstream behind the Keyway apps gateway. It verifies `X-Keyway-Identity` and
 * shows who the gateway says you are. GET / (page), GET /api/whoami (JSON), GET /healthz.
 */

export type WhoamiSettings = {
  audience: string;
  issuer: string;
  jwksUrl: string;
  docsUrl: string;
};

export function readSettings(env: NodeJS.ProcessEnv = process.env): WhoamiSettings {
  const audience = env.WHOAMI_AUDIENCE ?? "";
  if (!/^[a-z0-9.-]+$/.test(audience)) throw new Error("WHOAMI_AUDIENCE must be the route host");
  const issuer = new URL(env.KEYWAY_ISSUER ?? "https://keyway.example.com").origin;
  return {
    audience,
    issuer,
    jwksUrl: new URL(env.KEYWAY_JWKS_URL ?? `${issuer}/.well-known/keyway-gateway-keys.json`).href,
    docsUrl: `${issuer}/docs/gateway`,
  };
}

const snippetPath = fileURLToPath(new URL("../gateway-identity/verify-node.mjs", import.meta.url));
const snippet = (() => {
  try {
    const source = readFileSync(snippetPath, "utf8");
    // The verification function is what an app copies; the demo server around it is not.
    return source.slice(0, source.indexOf("createServer(")).trimEnd();
  } catch {
    return "// 見 Keyway › 應用整合";
  }
})();

const security = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; style-src 'self'; script-src 'self'; img-src https: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export function createWhoami(settings: WhoamiSettings, keys = new KeySet(settings.jwksUrl)) {
  async function describe(request: IncomingMessage) {
    const headers: PageInput["headers"] = {};
    for (const name of IDENTITY_HEADER_NAMES) {
      const value = request.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    const now = Date.now();
    const verification = await verifyIdentity(headers["x-keyway-identity"], keys, settings, now);
    return { headers, verification, now };
  }
  async function handle(request: IncomingMessage, response: ServerResponse) {
    const path = new URL(request.url ?? "/", "http://whoami.local").pathname;
    const send = (
      status: number,
      type: string,
      body: string,
      extra: Record<string, string> = {},
    ) => {
      response.writeHead(status, { "content-type": type, ...security, ...extra });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (request.method !== "GET" && request.method !== "HEAD")
      return send(405, "application/json", '{"error":"method_not_allowed"}', {
        allow: "GET, HEAD",
      });
    if (path === "/healthz") return send(200, "text/plain", "ok");
    if (path === "/static/style.css")
      return send(200, "text/css; charset=utf-8", stylesheet, {
        "cache-control": "public, max-age=3600",
      });
    if (path === "/static/copy.js")
      return send(200, "text/javascript; charset=utf-8", copyScript, {
        "cache-control": "public, max-age=3600",
      });
    if (path === "/api/whoami") {
      const { headers, verification } = await describe(request);
      return send(
        verification.ok ? 200 : 401,
        "application/json",
        JSON.stringify(
          {
            verified: verification.ok,
            reason: verification.ok ? null : verification.reason,
            audience: settings.audience,
            header: verification.header ?? null,
            claims: verification.claims ?? null,
            headers,
          },
          null,
          2,
        ),
      );
    }
    if (path !== "/") return send(404, "text/plain; charset=utf-8", "not found");
    const { headers, verification, now } = await describe(request);
    return send(
      200,
      "text/html; charset=utf-8",
      renderPage({ ...settings, verification, headers, snippet, now }),
    );
  }
  return createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain" });
      response.end("error");
    });
  });
}

if (import.meta.main) {
  const settings = readSettings();
  const server = createWhoami(settings);
  server.listen(Number(process.env.PORT ?? 8080), () =>
    process.stdout.write(`whoami for ${settings.audience} on :${process.env.PORT ?? 8080}\n`),
  );
  process.once("SIGTERM", () => server.close());
}

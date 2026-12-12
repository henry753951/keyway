import type { Failure, Verification } from "./verify.ts";

/** The whoami page: plain server-rendered HTML; every value from a request is escaped. */

export const IDENTITY_HEADER_NAMES = [
  "x-keyway-identity",
  "x-auth-request-user",
  "x-auth-request-email",
  "x-auth-request-preferred-username",
  "x-auth-request-name",
  "x-auth-request-groups",
  "x-auth-request-picture",
  "x-auth-request-kind",
  "x-keyway-token-id",
] as const;

export const failureText: Record<Failure, string> = {
  missing: "沒有收到 X-Keyway-Identity：這條路徑是公開的，或請求沒有經過閘道。",
  malformed: "格式不是 compact JWS（三段 base64url）。",
  unsupported_algorithm: "標頭不是 ES256，或缺少 kid。",
  unknown_key: "金鑰組裡沒有這個 kid。",
  keys_unavailable: "暫時取不到公開金鑰組。",
  bad_signature: "簽章不符：內容被改過，或不是 Keyway 閘道簽的。",
  wrong_issuer: "iss 不是設定的 Keyway。",
  wrong_audience: "aud 不是這個應用的網址：這份簽章屬於另一個應用。",
  expired: "已過期（exp 已過）。",
  not_yet_valid: "簽發時間在未來，請檢查伺服器時鐘。",
};

export type PageInput = {
  verification: Verification;
  headers: Partial<Record<(typeof IDENTITY_HEADER_NAMES)[number], string>>;
  audience: string;
  issuer: string;
  docsUrl: string;
  snippet: string;
  now: number;
};

const escape = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );

const claimLabels: Record<string, string> = {
  iss: "簽發者",
  aud: "對象（應用網址）",
  sub: "帳號 ID",
  preferred_username: "使用者名稱",
  email: "Email",
  name: "顯示名稱",
  roles: "角色",
  picture: "頭像",
  token_id: "權杖 ID",
  token_kind: "權杖類型",
  iat: "簽發時間",
  exp: "到期時間",
  jti: "簽章 ID",
};

function claimValue(name: string, value: unknown, now: number) {
  if ((name === "iat" || name === "exp") && typeof value === "number") {
    const at = new Date(value * 1000);
    const delta = Math.round(value - now / 1000);
    const relative =
      name === "exp" ? (delta >= 0 ? `，還有 ${delta} 秒` : `，${-delta} 秒前過期`) : "";
    return `<code>${value}</code><span class="sub">${escape(at.toISOString())}${relative}</span>`;
  }
  if (Array.isArray(value))
    return value.map((item) => `<span class="chip">${escape(item)}</span>`).join("");
  return `<code>${escape(typeof value === "string" ? value : JSON.stringify(value))}</code>`;
}

function initials(name: string) {
  const letters = [...name.trim()];
  return escape(letters.length ? letters.slice(0, /[㐀-鿿]/.test(name) ? 1 : 2).join("") : "?");
}

function personCard(input: PageInput) {
  const { verification } = input;
  const claims = verification.ok ? verification.claims : undefined;
  if (!claims)
    return `<section class="card person muted"><div class="avatar">?</div><div><h1>身分未確認</h1><p class="lead">${
      verification.ok
        ? ""
        : verification.reason === "missing"
          ? escape(failureText.missing)
          : "閘道轉來的身分沒有通過驗證（原因見下方），所以不使用其中的資料。"
    }</p></div></section>`;
  if (!claims.sub) {
    return `<section class="card person"><div class="avatar machine">⚙</div><div><h1>服務權杖</h1><p class="lead">這個請求用的是服務權杖，沒有對應的帳號。</p><p class="meta"><code>${escape(
      claims.token_id,
    )}</code></p></div></section>`;
  }
  const name = typeof claims.name === "string" ? claims.name : String(claims.preferred_username);
  const picture =
    typeof claims.picture === "string" && claims.picture.startsWith("https://")
      ? `<img class="avatar" src="${escape(claims.picture)}" alt="" referrerpolicy="no-referrer">`
      : `<div class="avatar" aria-hidden="true">${initials(name)}</div>`;
  const roles = Array.isArray(claims.roles) ? claims.roles : [];
  return `<section class="card person">${picture}<div><h1>${escape(name)}</h1><p class="lead">@${escape(
    claims.preferred_username,
  )} · ${escape(claims.email)}</p><p class="chips">${
    roles.length
      ? roles.map((role) => `<span class="chip">${escape(role)}</span>`).join("")
      : '<span class="sub">沒有角色</span>'
  }${
    claims.token_kind === "personal" ? '<span class="chip info">個人權杖</span>' : ""
  }</p></div></section>`;
}

function statusBlock(input: PageInput) {
  const { verification } = input;
  if (verification.ok)
    return `<section class="status ok" role="status"><span class="mark" aria-hidden="true">✓</span><div><strong>簽章已驗證</strong><p>ES256 · kid <code>${escape(
      verification.header.kid,
    )}</code> · aud 與 iss 相符，未過期。</p></div></section>`;
  return `<section class="status bad" role="status"><span class="mark" aria-hidden="true">✗</span><div><strong>未通過驗證 · <code>${escape(
    verification.reason,
  )}</code></strong><p>${escape(failureText[verification.reason])}</p></div></section>`;
}

/** The plain headers must agree with the signed claims; a mismatch means something rewrote them. */
function consistency(input: PageInput) {
  if (!input.verification.ok || !input.verification.claims.sub) return "";
  const claims = input.verification.claims;
  const pairs: [string, unknown, string | undefined][] = [
    ["x-auth-request-user", claims.sub, input.headers["x-auth-request-user"]],
    ["x-auth-request-email", claims.email, input.headers["x-auth-request-email"]],
    [
      "x-auth-request-preferred-username",
      claims.preferred_username,
      input.headers["x-auth-request-preferred-username"],
    ],
  ];
  const mismatched = pairs.filter(([, signed, plain]) => signed !== plain).map(([name]) => name);
  return mismatched.length
    ? `<p class="note bad">明文標頭與簽章不一致：${mismatched.map((name) => `<code>${escape(name)}</code>`).join("、")}。以簽章為準。</p>`
    : '<p class="note">明文標頭與簽章內容一致。</p>';
}

export function renderPage(input: PageInput): string {
  const verification = input.verification;
  const claims = verification.claims;
  const claimRows = claims
    ? Object.entries(claims)
        .map(
          ([name, value]) =>
            `<tr><th scope="row"><code>${escape(name)}</code><span class="sub">${escape(
              claimLabels[name] ?? "",
            )}</span></th><td>${claimValue(name, value, input.now)}</td></tr>`,
        )
        .join("")
    : "";
  const headerRows = IDENTITY_HEADER_NAMES.map((name) => {
    const value = input.headers[name];
    const shown =
      value === undefined
        ? '<span class="sub">未收到</span>'
        : name === "x-auth-request-name"
          ? `<code>${escape(value)}</code><span class="sub">解碼：${escape(safeDecode(value))}</span>`
          : `<code class="wrap">${escape(value)}</code>`;
    return `<tr><th scope="row"><code>${name}</code></th><td>${shown}</td></tr>`;
  }).join("");
  // The public address, even when this deployment fetches the key set in-cluster.
  const curl = `curl -s ${input.issuer}/.well-known/keyway-gateway-keys.json`;
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Whoami · Keyway 範例應用</title>
<link rel="stylesheet" href="/static/style.css">
<script src="/static/copy.js" defer></script>
</head>
<body>
<main>
<p class="eyebrow">Keyway 範例應用 · <code>${escape(input.audience)}</code></p>
${personCard(input)}
${statusBlock(input)}
${claims ? `<section><h2>簽章內容（claims）${verification.ok ? "" : " · 未通過驗證，僅供除錯"}</h2><div class="card table"><table>${claimRows}</table></div></section>` : ""}
<section><h2>收到的身分標頭</h2>${consistency(input)}<div class="card table"><table>${headerRows}</table></div>
<p class="note">閘道會移除訪客自己帶的這些標頭，只轉送閘道產生的值。明文標頭沒有簽章，只在驗證 X-Keyway-Identity 之後使用。</p></section>
<section><h2>在你的應用驗證</h2>
<p class="note">公開金鑰組（JWKS）：</p>
<div class="code"><button type="button" class="copy" data-copy="jwks">複製</button><pre id="jwks"><code>${escape(curl)}</code></pre></div>
<p class="note">Node.js（<code>jose</code>）：檢查 <code>iss</code>、<code>aud</code>（你的應用網址）與到期時間。</p>
<div class="code"><button type="button" class="copy" data-copy="node">複製</button><pre id="node"><code>${escape(input.snippet)}</code></pre></div>
<p class="note">JSON 版本：<a href="/api/whoami"><code>GET /api/whoami</code></a>。Python、Go 與完整說明見 <a href="${escape(input.docsUrl)}">Keyway › 應用整合</a>。</p>
</section>
</main>
</body>
</html>`;
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const stylesheet = `:root{--background:#f6f5f0;--foreground:#191c18;--card:#fff;--muted:#efeee8;--muted-foreground:#676c63;--primary:#213c2e;--success:#2e7048;--success-soft:#e3efe4;--destructive:#b3261e;--destructive-soft:#f9e6e4;--info:#36678a;--border:#e3e1d9;--link:#1d7a4c;color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:var(--background);color:var(--foreground);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang TC","Noto Sans TC",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:46rem;margin:0 auto;padding:40px 16px 64px}
code,pre{font-family:ui-monospace,"SFMono-Regular","SF Mono",Menlo,monospace;font-size:13px}
a{color:var(--link)}
h1{font-size:24px;line-height:1.25;margin:0;letter-spacing:-.01em}
h2{font-size:15px;margin:32px 0 10px}
.eyebrow{margin:0 0 14px;color:var(--muted-foreground);font-size:13px}
.card{background:var(--card);border-radius:20px}
.person{display:flex;gap:16px;align-items:center;padding:20px}
.person.muted h1{color:var(--muted-foreground)}
.avatar{flex:none;width:64px;height:64px;border-radius:50%;display:grid;place-items:center;background:var(--primary);color:var(--background);font-size:24px;font-weight:600;object-fit:cover}
.muted .avatar{background:var(--muted);color:var(--muted-foreground)}
.machine{background:var(--info)}
.lead{margin:2px 0 0;color:var(--muted-foreground);overflow-wrap:anywhere}
.meta{margin:6px 0 0}
.chips{margin:10px 0 0;display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-block;padding:2px 10px;border-radius:999px;background:var(--muted);font-size:12px;margin:0 4px 4px 0}
.chip.info{background:#e4edf4;color:var(--info)}
.status{display:flex;gap:12px;align-items:flex-start;margin-top:12px;padding:14px 18px;border-radius:16px}
.status p{margin:2px 0 0;font-size:13px}
.status.ok{background:var(--success-soft);color:var(--success)}
.status.bad{background:var(--destructive-soft);color:var(--destructive)}
.mark{font-size:20px;line-height:1.2;font-weight:700}
.table{overflow:hidden}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;vertical-align:top;padding:10px 16px;border-top:1px solid var(--border)}
tr:first-child th,tr:first-child td{border-top:0}
th{width:38%;font-weight:500}
td{overflow-wrap:anywhere}
.sub{display:block;color:var(--muted-foreground);font-size:12px;font-weight:400}
.wrap{word-break:break-all}
.note{color:var(--muted-foreground);font-size:13px;margin:8px 0}
.note.bad{color:var(--destructive)}
.code{position:relative;background:#1f2420;color:#eef0ea;border-radius:16px;margin:8px 0 16px}
.code pre{margin:0;padding:16px;overflow-x:auto}
.copy{position:absolute;top:8px;right:8px;border:0;border-radius:999px;padding:4px 12px;background:#323a34;color:#eef0ea;font:inherit;font-size:12px;cursor:pointer}
.copy:focus-visible{outline:2px solid #cdf04f;outline-offset:2px}
@media (max-width:520px){th{width:auto;display:block;border-bottom:0;padding-bottom:0}td{display:block;border-top:0;padding-top:4px}.person{align-items:flex-start}}
`;

export const copyScript = `document.addEventListener("click", async (event) => {
  const button = event.target instanceof Element ? event.target.closest("[data-copy]") : null;
  if (!button) return;
  const source = document.getElementById(button.getAttribute("data-copy"));
  try {
    await navigator.clipboard.writeText(source.textContent);
    button.textContent = "已複製";
  } catch {
    button.textContent = "無法複製";
  }
  setTimeout(() => (button.textContent = "複製"), 1600);
});
`;

import type { ReactNode } from "react";
import goSample from "../../../../../examples/gateway-identity/verify.go?raw";
import nodeSample from "../../../../../examples/gateway-identity/verify-node.mjs?raw";
import pythonSample from "../../../../../examples/gateway-identity/verify.py?raw";
import type { CodeSample } from "./code-block";

/**
 * Reference data for 應用整合: the headers, claims and code samples. The samples are the very
 * files the API test suite runs (examples/gateway-identity), so what is shown is what works.
 */

export const KEYWAY_ORIGIN = "https://keyway.example.com";
export const KEYS_URL = `${KEYWAY_ORIGIN}/.well-known/keyway-gateway-keys.json`;
export const EXAMPLE_HOST = "example.apps.example.com";

const C = ({ children }: { children: ReactNode }) => (
  <code className="rounded-md bg-muted px-1 py-0.5 font-mono text-[0.92em]">{children}</code>
);
export { C as InlineCode };

export type ReferenceRow = { name: string; type?: string; text: ReactNode; when?: ReactNode };

export const headerRows: ReferenceRow[] = [
  {
    name: "X-Keyway-Identity",
    text: "ES256 簽章的 compact JWS，內容見下方 claims。",
    when: "登入或權杖通過的請求",
  },
  {
    name: "X-Auth-Request-User",
    text: (
      <>
        帳號 ID（UUID），與 <C>sub</C> 相同。
      </>
    ),
    when: "有帳號時：瀏覽器登入、個人權杖",
  },
  { name: "X-Auth-Request-Preferred-Username", text: "使用者名稱。", when: "同上" },
  { name: "X-Auth-Request-Email", text: "Email。", when: "同上" },
  {
    name: "X-Auth-Request-Name",
    text: (
      <>
        顯示名稱。UTF-8 再 percent-encode，用 <C>decodeURIComponent</C>、<C>urllib.parse.unquote</C>{" "}
        或 <C>url.PathUnescape</C> 解碼。
      </>
    ),
    when: "同上",
  },
  {
    name: "X-Auth-Request-Groups",
    text: (
      <>
        Keyway 角色，逗號分隔，例如 <C>member,admin</C>。
      </>
    ),
    when: "有角色時",
  },
  {
    name: "X-Auth-Request-Picture",
    text: "頭像的絕對 https 網址。",
    when: "帳號有頭像時（Keyway 目前尚未提供頭像）",
  },
  { name: "X-Keyway-Token-Id", text: "存取權杖 ID。", when: "以存取權杖通過的請求" },
];

export const claimRows: ReferenceRow[] = [
  {
    name: "iss",
    type: "string",
    text: (
      <>
        Keyway 網址 <C>{KEYWAY_ORIGIN}</C>。
      </>
    ),
  },
  {
    name: "aud",
    type: "string",
    text: (
      <>
        路由網址，例如 <C>{EXAMPLE_HOST}</C>。只對這個應用有效。
      </>
    ),
  },
  { name: "sub", type: "string", text: "帳號 ID。服務權杖沒有。" },
  { name: "preferred_username", type: "string", text: "使用者名稱。" },
  { name: "email", type: "string", text: "Email。" },
  { name: "name", type: "string", text: "顯示名稱（一般 UTF-8 字串）。" },
  { name: "roles", type: "string[]", text: "簽發當下的 Keyway 角色。" },
  { name: "picture", type: "string", text: "頭像網址，只在帳號有頭像時出現。" },
  {
    name: "sid",
    type: "string",
    text: "瀏覽器工作階段 ID。收到 session.revoked 時，用它結束應用自己的工作階段。",
  },
  { name: "token_id", type: "string", text: "存取權杖 ID，只在以權杖存取時出現。" },
  {
    name: "token_kind",
    type: '"personal" | "service"',
    text: (
      <>
        個人權杖（<C>sub</C> 是擁有者）或服務權杖（沒有 <C>sub</C>）。
      </>
    ),
  },
  { name: "iat", type: "number", text: "簽發時間（Unix 秒）。" },
  {
    name: "exp",
    type: "number",
    text: (
      <>
        到期時間，<C>iat + 60</C>。
      </>
    ),
  },
  {
    name: "jti",
    type: "string",
    text: "這份簽章的 ID。閘道在有效期內會重用同一份簽章，所以不能當成單一請求的 ID 或防重放依據。",
  },
];

export const curlSample = `# 公開金鑰組
curl -s ${KEYS_URL}

# 用存取權杖呼叫範例應用，看閘道轉給服務的身分
curl -s -H "Authorization: Bearer $KEYWAY_TOKEN" https://${EXAMPLE_HOST}/api/whoami

# 只解碼、不驗證：除錯時檢視 claims
printf '%s' "$JWS" | cut -d. -f2 | tr '_-' '/+' | base64 -d 2>/dev/null; echo`;

export const samples: readonly CodeSample[] = [
  {
    value: "node",
    label: "Node.js",
    code: nodeSample.trim(),
    note: (
      <>
        使用 <C>jose</C>：<C>createRemoteJWKSet</C> 會快取金鑰組，遇到未知 <C>kid</C> 時重新取得。
      </>
    ),
  },
  {
    value: "python",
    label: "Python",
    code: pythonSample.trim(),
    note: (
      <>
        使用 <C>pyjwt[crypto]</C>：<C>PyJWKClient</C> 快取金鑰組並在未知 <C>kid</C> 時重新取得。
      </>
    ),
  },
  {
    value: "go",
    label: "Go",
    code: goSample.trim(),
    note: "只用標準函式庫（Go 1.25+）。金鑰組快取 5 分鐘，未知 kid 時重新取得（最多每 10 秒一次）。",
  },
  { value: "curl", label: "curl", code: curlSample, note: "除錯用：檢視金鑰組與實際收到的身分。" },
];

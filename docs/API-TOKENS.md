# API 權杖

API 權杖讓你自己的腳本以你的身分呼叫 Keyway API（`/api/v1`）。它和路由存取權杖（`kwy_…`，讓程式通過應用路由的登入保護）是兩種東西，兩者都在 **帳號安全 › 權杖**（`/security/tokens`）建立與管理。

## 建立與使用

1. 在 **帳號安全 › 權杖** 按「建立權杖」，選 **API 權杖**。
2. 取名、勾選它可以做的事（scope），選有效期限（30 天、90 天、180 天或 1 年；最長一年，一定會到期）。
3. 確認是你本人後，權杖 `kwp_…` 只顯示這一次。Keyway 只保存它的 SHA-256 雜湊。

```sh
curl https://keyway.example.com/api/v1/me \
  -H "Authorization: Bearer kwp_…"
```

腳本不需要 cookie，也不需要 `Origin` 標頭。

## Scope

| Scope                 | 可以做的事                                                         |
| --------------------- | ------------------------------------------------------------------ |
| `profile:read`        | 讀取自己的帳號資料與登入裝置清單                                   |
| `apps:read`           | 讀取我能開啟與我負責的應用、路由                                   |
| `apps:write`          | 修改我負責的應用與它們的路由、連結、圖示；不含 SSO 密鑰與服務權杖 |
| `notifications:read`  | 讀取通知清單與未讀數                                               |
| `notifications:write` | 標為已讀、刪除、清除已讀                                           |
| `announcements:read`  | 讀取公告                                                           |
| `announcements:write` | 發佈、修改、刪除公告（仍需有發佈權限）                             |

每個操作接受哪個 scope，寫在 API 文件（`/api/docs`）每個操作的最後一行，也在 `/api/openapi.json` 的 `x-keyway-scope`。

## 限制

- **沒有管理員權限。** 管理員的權杖也一樣：它只有擁有者的一般角色。
- **不能做需要「確認是你本人」的事**，也不能呼叫登入、Passkey、兩步驟驗證、Email、連結帳號、登入裝置、權杖管理（包括建立另一個權杖）、單一登入密鑰與管理主控台的操作。這些操作回應 `403 api_token_not_allowed`。
- 缺少 scope：`403 insufficient_scope`，`WWW-Authenticate` 標頭寫著需要的 scope。
- 權杖無效、過期、已撤銷，或擁有者被停用：`401 invalid_token`。
- 每人最多同時 20 個使用中的 API 權杖。

## 換新、撤銷與到期

- **換新權杖** 產生新的祕密，舊的還能用 1 小時，讓腳本有時間換上。
- **撤銷** 立即生效，無法復原。管理員可以在 **管理主控台 › 權杖** 看到並撤銷所有人的 API 權杖，但看不到權杖內容。
- 到期前 7 天，擁有者會收到站內通知與推播（`security.api_token_expiring`）。
- 已撤銷或已到期 30 天的權杖會被清除。
- 用權杖做的每個變更都留下稽核紀錄 `api_token.request`；換新與撤銷各有自己的紀錄。

## 限流

只有會寄信或發通知的操作有限流：公告、邀請連結、登入驗證碼，以及會通知當事人的管理操作。其他操作不限次數。被限流時回應 `429`，帶 `Retry-After`（秒）與 `{ "error": "rate_limited", "retryAfter": 秒 }`。各操作的限額寫在 API 文件裡。

## Interactive command-line access

Use GET /api/v1/cli/config on the trusted Keyway origin. The public client
`keyway-cli` needs no client secret. Check the exact issuer against OpenID
discovery. Sign in through the browser with PKCE S256 and a loopback callback
or use the device authorization endpoint and display the user code on the
requesting device. The API resource is the returned portalResource. Ask for
`openid profile email roles offline_access`. Store rotating refresh tokens in
the OS credential store, replace on every refresh and never print them. Access
tokens last five minutes. Never approve a code started by another person.

List sessions with GET /api/v1/me/cli-sessions and revoke one with POST
/api/v1/me/cli-sessions/{id}/revoke. Browser-only operations still require a
browser. Automation accounts use separate Ed25519 credentials, are disabled by
default and cannot sign in through the member login page.

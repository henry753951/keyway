# 應用整合：閘道身分（X-Keyway-Identity）

應用路由（`*.apps.example.com`、`*.int.example.com`）前面的閘道會先確認訪客身分，再把請求轉給你的服務。服務可以從請求標頭得知「這是誰」，並用 Keyway 公開的金鑰驗證這份身分確實來自 Keyway 閘道。Keyway 內的同一份說明在 **應用路由 › 應用整合**（`/docs/gateway`）。

## 概覽

- 需要登入或權杖的路徑，閘道會加上 `X-Keyway-Identity`：一份 ES256 簽章的 compact JWS（JWT 格式），有效 60 秒，只對你這條路由的網址有效（`aud`）。
- 同時附上方便讀取的明文標頭（`X-Auth-Request-*`）。明文標頭**沒有簽章**，只在驗證 `X-Keyway-Identity` 之後當作快捷方式使用。
- 公開路徑不帶任何身分標頭。訪客自己送來的同名標頭一律被閘道移除，所以「收到」代表「閘道產生」，但「閘道產生」仍要靠簽章證明——你的服務也可能被別的路徑連到。
- 公開金鑰：`https://keyway.example.com/.well-known/keyway-gateway-keys.json`（JWKS，可快取 5 分鐘）。

## 運作方式

```text
瀏覽器 / 權杖用戶端
   │  https://example.apps.example.com/...
   ▼
Traefik ──forwardAuth──▶ gateway agent（同機，記憶體內判斷，不呼叫 Keyway）
   │                        │ 允許：回傳身分標頭 + 以閘道金鑰簽章的 X-Keyway-Identity
   │◀───────────────────────┘ 拒絕：302 到 Keyway 登入 / 401 / 403
   │  移除訪客自帶的身分標頭，換成 agent 回傳的版本
   ▼
你的服務（upstream）── 驗證簽章 ──▶ JWKS（Keyway，快取）
```

Keyway 產生並輪替簽章金鑰，私鑰以只有閘道 agent 能解開的方式放進 agent 定期取得的簽章存取狀態；每個請求的簽章都在 agent 本機完成，同一個登入在同一條路由上的簽章會重複使用到剩 30 秒為止。

## 收到的標頭

| 標頭                                | 內容                                                                                                    | 何時出現                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `X-Keyway-Identity`                 | ES256 compact JWS，見下方 claims                                                                        | 登入或權杖通過的請求                              |
| `X-Auth-Request-User`               | 與 `sub` 相同：帳號 ID（UUID）                                                                             | 有身分時（瀏覽器登入、個人權杖）                  |
| `X-Auth-Request-Preferred-Username` | 使用者名稱                                                                                              | 同上                                              |
| `X-Auth-Request-Email`              | Email                                                                                                   | 同上                                              |
| `X-Auth-Request-Name`               | 顯示名稱，UTF-8 再 percent-encode（`decodeURIComponent` / `urllib.parse.unquote` / `url.PathUnescape`） | 同上                                              |
| `X-Auth-Request-Groups`             | Keyway 角色，逗號分隔（例如 `member,admin`）                                                    | 有角色時                                          |
| `X-Auth-Request-Picture`            | 頭像的絕對 https 網址                                                                                   | 帳號有頭像時（Keyway 目前尚未提供頭像，暫不出現） |
| `X-Keyway-Token-Id`                 | 存取權杖 ID                                                                                             | 以存取權杖通過的請求                              |

HTTP 標頭只能可靠傳送 ASCII，所以顯示名稱以 percent-encoding 傳送；簽章裡的 `name` 是一般 UTF-8 字串。閘道不轉送 `Authorization` 中的 `kwy_` 存取權杖與閘道 cookie；應用自己的 cookie 與其他 `Authorization` 照常保留。

## 身分簽章（JWS）驗證

1. 讀取 `X-Keyway-Identity`。沒有就當作未登入（公開路徑本來就不會有）。
2. 解析 JWS 標頭：`alg` 必須是 `ES256`，`kid` 指向金鑰組裡的金鑰。不接受其他演算法（包括 `none`）。
3. 從 `https://keyway.example.com/.well-known/keyway-gateway-keys.json` 取得金鑰組並快取；遇到不認得的 `kid` 時重新取得一次（加上節流，例如 10–30 秒一次）。
4. 以 P-256 公鑰驗證簽章（JWS 簽章為 64 bytes 的 `r‖s`）。
5. 檢查 `iss` = `https://keyway.example.com`、`aud` = **你自己的路由網址**（設定值，不要取自請求的 Host）、`exp` 未過，容許幾秒時鐘誤差。
6. 通過後才使用 claims（或明文標頭）。授權仍由你的服務決定：`roles` 是 Keyway 角色，應用自己的資料與欄位權限照舊由應用負責。

### Claims

| Claim                | 型別                        | 說明                                                                                         |
| -------------------- | --------------------------- | -------------------------------------------------------------------------------------------- |
| `iss`                | string                      | Keyway 網址 `https://keyway.example.com`                                                     |
| `aud`                | string                      | 路由網址，例如 `example.apps.example.com`；只對這個應用有效                                   |
| `sub`                | string                      | 帳號 ID；服務權杖沒有                                                                         |
| `sid`                | string                      | 這次瀏覽器登入的 ID，可用來對應應用自己的 session；權杖請求沒有                              |
| `preferred_username` | string                      | 使用者名稱                                                                                   |
| `email`              | string                      | Email                                                                                        |
| `name`               | string                      | 顯示名稱                                                                                     |
| `roles`              | string[]                    | Keyway 角色（簽發當下）                                                                      |
| `picture`            | string                      | 頭像網址，只在帳號有頭像時出現                                                               |
| `token_id`           | string                      | 存取權杖 ID，只在以權杖存取時出現                                                            |
| `token_kind`         | `"personal"` \| `"service"` | 個人權杖（`sub` 為擁有者）或服務權杖（沒有 `sub`）                                           |
| `iat`                | number                      | 簽發時間（Unix 秒）                                                                          |
| `exp`                | number                      | 到期時間，`iat + 60`                                                                         |
| `jti`                | string                      | 這份簽章的 ID。閘道會在有效期內重用同一份簽章，所以 `jti` 不能當成單一請求的 ID 或防重放依據 |

JWS 標頭：`{"alg":"ES256","kid":"…","typ":"JWT"}`。`kid` 是金鑰的 RFC 7638 thumbprint。

## 程式碼範例

以下三個範例都是可執行的最小服務，並在 Keyway 測試中以本機產生的金鑰組實際執行（Python 在有安裝 `pyjwt[crypto]` 時執行）。環境變數 `APP_HOST` 是你的路由網址。

### Node.js（`jose`）

```js
// npm install jose
import { createServer } from "node:http";
import { createRemoteJWKSet, jwtVerify } from "jose";

const ISSUER = process.env.KEYWAY_ISSUER ?? "https://keyway.example.com";
// Your route's own host. Configure it; never take it from the request.
const AUDIENCE = process.env.APP_HOST ?? "example.apps.example.com";
// Cached in memory; an unknown kid (after a key rotation) triggers one refetch.
const JWKS = createRemoteJWKSet(
  new URL(process.env.KEYWAY_JWKS_URL ?? `${ISSUER}/.well-known/keyway-gateway-keys.json`),
);

/** The verified identity claims, or null. Read nothing from X-Auth-Request-* before this. */
export async function keywayIdentity(headers) {
  const token = headers["x-keyway-identity"];
  if (typeof token !== "string") return null;
  try {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["ES256"],
      clockTolerance: 5,
    });
    return payload;
  } catch {
    return null;
  }
}

createServer(async (request, response) => {
  const identity = await keywayIdentity(request.headers);
  if (!identity) {
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "unauthenticated" }));
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(
    JSON.stringify({
      user: identity.sub ?? null, // absent for service tokens
      username: identity.preferred_username ?? null,
      roles: identity.roles ?? [],
      token: identity.token_kind ?? null,
    }),
  );
}).listen(Number(process.env.PORT ?? 8080));
```

### Python（PyJWT）

```python
# pip install "pyjwt[crypto]"
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import jwt

ISSUER = os.environ.get("KEYWAY_ISSUER", "https://keyway.example.com")
# Your route's own host. Configure it; never take it from the request.
AUDIENCE = os.environ.get("APP_HOST", "example.apps.example.com")
# Caches the key set; an unknown kid (after a key rotation) triggers one refetch.
JWKS = jwt.PyJWKClient(
    os.environ.get("KEYWAY_JWKS_URL", f"{ISSUER}/.well-known/keyway-gateway-keys.json"),
    lifespan=300,
)


def keyway_identity(headers):
    """The verified identity claims, or None. Read no X-Auth-Request-* header before this."""
    token = headers.get("X-Keyway-Identity")
    if not token:
        return None
    try:
        key = JWKS.get_signing_key_from_jwt(token)
        return jwt.decode(
            token,
            key.key,
            algorithms=["ES256"],
            issuer=ISSUER,
            audience=AUDIENCE,
            leeway=5,
            options={"require": ["iss", "aud", "iat", "exp"]},
        )
    except jwt.PyJWTError:
        return None


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        identity = keyway_identity(self.headers)
        status, body = (
            (401, {"error": "unauthenticated"})
            if identity is None
            else (
                200,
                {
                    "user": identity.get("sub"),  # absent for service tokens
                    "username": identity.get("preferred_username"),
                    "roles": identity.get("roles", []),
                    "token": identity.get("token_kind"),
                },
            )
        )
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())


ThreadingHTTPServer(("", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
```

### Go（標準函式庫）

```go
// Standard library only (Go 1.25+).
package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

var (
	issuer = env("KEYWAY_ISSUER", "https://keyway.example.com")
	// Your route's own host. Configure it; never take it from the request.
	audience = env("APP_HOST", "example.apps.example.com")
	jwks     = &keySet{url: env("KEYWAY_JWKS_URL", issuer+"/.well-known/keyway-gateway-keys.json")}
)

type Identity struct {
	Issuer            string   `json:"iss"`
	Audience          string   `json:"aud"`
	Subject           string   `json:"sub,omitempty"` // empty for service tokens
	PreferredUsername string   `json:"preferred_username,omitempty"`
	Email             string   `json:"email,omitempty"`
	Name              string   `json:"name,omitempty"`
	Roles             []string `json:"roles,omitempty"`
	Picture           string   `json:"picture,omitempty"`
	TokenID           string   `json:"token_id,omitempty"`
	TokenKind         string   `json:"token_kind,omitempty"`
	IssuedAt          int64    `json:"iat"`
	Expires           int64    `json:"exp"`
	ID                string   `json:"jti"`
}

// KeywayIdentity returns the verified claims. Read no X-Auth-Request-* header before this.
func KeywayIdentity(r *http.Request) (*Identity, error) {
	parts := strings.Split(r.Header.Get("X-Keyway-Identity"), ".")
	if len(parts) != 3 {
		return nil, errors.New("missing or malformed")
	}
	var header struct{ Alg, Kid string }
	if err := decodeSegment(parts[0], &header); err != nil || header.Alg != "ES256" {
		return nil, errors.New("unsupported header")
	}
	key, err := jwks.key(header.Kid)
	if err != nil {
		return nil, err
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(signature) != 64 {
		return nil, errors.New("bad signature")
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	rs, ss := new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])
	if !ecdsa.Verify(key, digest[:], rs, ss) {
		return nil, errors.New("bad signature")
	}
	var claims Identity
	if err := decodeSegment(parts[1], &claims); err != nil {
		return nil, err
	}
	now, skew := time.Now().Unix(), int64(5)
	switch {
	case claims.Issuer != issuer:
		return nil, errors.New("wrong issuer")
	case claims.Audience != audience:
		return nil, errors.New("wrong audience")
	case claims.Expires+skew < now:
		return nil, errors.New("expired")
	case claims.IssuedAt-skew > now:
		return nil, errors.New("issued in the future")
	}
	return &claims, nil
}

// keySet caches the published keys and refetches on an unknown kid (at most every 10 s).
type keySet struct {
	url     string
	mu      sync.Mutex
	keys    map[string]*ecdsa.PublicKey
	fetched time.Time
}

func (s *keySet) key(kid string) (*ecdsa.PublicKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if key, ok := s.keys[kid]; ok && time.Since(s.fetched) < 5*time.Minute {
		return key, nil
	}
	if time.Since(s.fetched) > 10*time.Second {
		if err := s.refresh(); err != nil && s.keys == nil {
			return nil, err
		}
	}
	if key, ok := s.keys[kid]; ok {
		return key, nil
	}
	return nil, errors.New("unknown key")
}

func (s *keySet) refresh() error {
	s.fetched = time.Now()
	client := http.Client{Timeout: 5 * time.Second}
	response, err := client.Get(s.url)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	var set struct {
		Keys []struct{ Kty, Crv, Kid, X, Y string }
	}
	if err := json.NewDecoder(response.Body).Decode(&set); err != nil {
		return err
	}
	keys := map[string]*ecdsa.PublicKey{}
	for _, jwk := range set.Keys {
		x, errX := base64.RawURLEncoding.DecodeString(jwk.X)
		y, errY := base64.RawURLEncoding.DecodeString(jwk.Y)
		if jwk.Kty != "EC" || jwk.Crv != "P-256" || errX != nil || errY != nil || len(x) != 32 || len(y) != 32 {
			continue
		}
		key, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), append(append([]byte{4}, x...), y...))
		if err == nil {
			keys[jwk.Kid] = key
		}
	}
	s.keys = keys
	return nil
}

func decodeSegment(segment string, into any) error {
	raw, err := base64.RawURLEncoding.DecodeString(segment)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, into)
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		identity, err := KeywayIdentity(r)
		if err != nil {
			w.WriteHeader(http.StatusUnauthorized)
			json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		json.NewEncoder(w).Encode(map[string]any{
			"user":     nilIfEmpty(identity.Subject),
			"username": nilIfEmpty(identity.PreferredUsername),
			"roles":    append([]string{}, identity.Roles...),
			"token":    nilIfEmpty(identity.TokenKind),
		})
	})
	http.ListenAndServe(":"+env("PORT", "8080"), nil)
}

func nilIfEmpty(value string) any {
	if value == "" {
		return nil
	}
	return value
}
```

### curl

```sh
# 公開金鑰組
curl -s https://keyway.example.com/.well-known/keyway-gateway-keys.json

# 用存取權杖呼叫範例應用，看閘道轉給服務的身分
curl -s -H "Authorization: Bearer $KEYWAY_TOKEN" https://example.apps.example.com/api/whoami

# 只解碼、不驗證：除錯時檢視 claims
printf '%s' "$JWS" | cut -d. -f2 | tr '_-' '/+' | base64 -d 2>/dev/null; echo
```

## 應用的登入連結（`/_keyway/`）

每個路由網址底下都有這幾個路徑，由閘道直接回答，不會轉給應用：

| 路徑                                          | 用途                                                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /_keyway/login?return=/path`             | 「登入」連結。免登入路由也能用；登入後回到 `return`（只接受站內相對路徑）                                      |
| `GET /_keyway/login?return=/path&prompt=none` | 不顯示任何頁面：已登入就帶身分回來，否則回到 `return?keyway_login=none`                                        |
| `POST /_keyway/logout?return=/path`           | 登出這個應用（只接受同站表單或 `fetch`；`GET` 只顯示確認按鈕）                                                 |
| `GET /_keyway/me`                             | `{signedIn, sub, email, name, username, roles, sid, expiresAt}` 或 `{signedIn:false, login}`；不快取、不開放 CORS |

免登入路由上，已登入的人進入時會帶著身分（標頭與 JWS），未登入的人照常進入但沒有身分標頭。

## 金鑰輪替

- 金鑰每 30 天自動輪替。新金鑰會先出現在金鑰組中，10 分鐘後閘道才開始用它簽章；舊金鑰在新金鑰啟用後仍公開 24 小時。依標準快取（5 分鐘）的應用不會遇到未知 `kid`。
- 緊急輪替（疑似外洩）由管理員執行，會立即換新並把舊金鑰從金鑰組移除；仍快取舊金鑰組的應用會在下次遇到新 `kid` 時重新取得。請務必實作「未知 `kid` 時重新取得」。
- 不要把公鑰寫死在程式或設定檔中。

## 安全須知

- **先驗證，再相信。** 沒有驗證簽章前，不要依據任何 `X-Auth-Request-*` 標頭做授權；閘道會移除訪客自帶的版本，但你的服務若被其他途徑連到（同網段、port-forward、設定錯誤），這些標頭可以被任意偽造。
- **檢查 `aud`。** 每份簽章只對一條路由有效。不檢查 `aud` 的話，另一個應用收到的簽章可以拿來冒用你的應用。
- **檢查 `exp`，容許少量時鐘誤差。** 5 秒左右即可；伺服器請開 NTP。
- **固定演算法。** 只接受 `ES256`。
- **不要直接對外暴露 upstream。** 服務只接受閘道（Traefik）的連線，例如以防火牆或只連到閘道的 Docker 網路限制來源。
- **權杖請求。** 以存取權杖通過的請求帶 `token_id` 與 `token_kind`；服務權杖沒有帳號（沒有 `sub`），應用要決定它能做什麼。權杖本身不會轉給應用。
- **權限即時性。** 角色變更約一秒內反映到閘道；已簽出的簽章最長 60 秒內仍帶舊角色。高風險操作請在應用內另行確認（例如要求再次輸入或使用應用自己的權限）。

## 範例應用

`example.apps.example.com`（whoami）顯示閘道轉給它的身分、簽章驗證結果（✓／✗ 與原因）、解碼後的 claims 與收到的身分標頭，並提供 `GET /api/whoami` JSON。原始碼與 Dockerfile 在 `examples/whoami/`；上面的 Node.js、Python、Go 範例在 `examples/gateway-identity/`。

## 疑難排解

| 症狀                     | 原因與處理                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| 沒有 `X-Keyway-Identity` | 路徑是公開的；或請求沒有經過閘道；或閘道 agent 還沒有身分金鑰（Keyway 與 agent 需同一版本）。 |
| `aud` 不符               | `APP_HOST` 設成別的網址，或同一個服務掛在多條路由下（每條路由各自設定）。                     |
| 簽章不符                 | 標頭被代理改寫或截斷；或驗證時用錯金鑰組網址。                                                |
| 未知 `kid`               | 金鑰剛緊急輪替：讓程式在未知 `kid` 時重新取得金鑰組。                                         |
| 已過期                   | 伺服器時鐘偏差；檢查 NTP，或給 5 秒容許誤差。                                                 |
| 顯示名稱是 `%E8%A8%B1…`  | `X-Auth-Request-Name` 是 percent-encoded，需要解碼；或改讀簽章裡的 `name`。                   |

## 維運（Keyway 管理員）

- 金鑰儲存在 `GatewayIdentityKey`：只有公開 JWK 與以 `GATEWAY_AGENT_TOKEN` 衍生金鑰（HKDF-SHA256 → AES-256-GCM，`kid` 為附加驗證資料）封裝的私鑰；Keyway 不保存明文私鑰。更換 agent token 會自動換新金鑰。
- 手動輪替（在 API 容器內，使用 API 的環境變數）：`node apps/api/src/scripts/gateway-identity-key.ts rotate`（預先公開，10 分鐘後啟用）、`--now`（立即）、`--revoke-previous`（立即並移除舊金鑰）。`status` 列出金鑰。
- 金鑰組由 API（3001）提供；`deploy/traefik/keyway.yaml` 的 `keyway-api` router 以精確路徑和較高的 priority 把它轉到 API，先於 OIDC 的 `/.well-known/`。

## 逐站憑證與管理區

閘道代理預設維持 `GATEWAY_TLS_MODE=wildcard`。只有逐站 HTTP-01 或 TLS-ALPN-01 的部署，可在代理設定 `GATEWAY_TLS_MODE=per-host`，並用 `GATEWAY_CERT_RESOLVER` 指向已設定的 Traefik resolver。WAN 會依實際主機名申請憑證，包括個人前綴。內網名稱須由部署者提供憑證。請先確認驗證流量可到達 resolver，並持久保存 ACME 狀態。憑證探測使用 `GATEWAY_TLS_PROBE`，以各站 SNI 驗證信任鏈和主機名。

若管理區僅限管理員，將代理的 `GATEWAY_ADMIN_SUFFIX` 設為 API 的 `APP_ROUTE_INFRA_SUFFIX`，例如 `mgmt.example.com`。簽署設定中的管理區必須與代理一致。該區請使用 HTTPS 與「需要登入」。每次存取都要同時符合應用授權和目前的 admin 角色。公開路徑、訪客、權杖或其他存取模式無法替代管理員登入。此限制不會授予主機權限，也不會開放未核准的上游。

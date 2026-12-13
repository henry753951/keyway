# Synology DSM integration

Keyway can sign people in to a Synology NAS (DSM 7.3 or later) with OIDC and manage one DSM account per Keyway account through the DSM API. Provisioning never adopts an existing account. Operators can explicitly link a verified existing account with a narrower policy.

## OIDC configuration

1. In Keyway, open **NAS 帳號** (`/admin/nas`) and create the NAS single sign-on application there. It is a confidential OIDC client with slug `nas` and client ID `NAS_OIDC_CLIENT_ID` (default `nas`); the general application directory refuses that client ID. Use the DSM origin as the exact redirect URI (for example `https://nas.example.com/`) and scopes `openid profile email`.
2. DSM's authorization request omits PKCE and DSM verifies RS256 ID tokens, so the NAS page creates the client with RS256 and the per-client PKCE exception (see [Application SSO](APPLICATION-SSO.md)). The exact HTTPS callback and client secret stay required. RS256 needs an RSA key in `OIDC_JWKS_JSON`; `scripts/generate-env.mjs` includes one.
3. In DSM, choose the generic OIDC profile with issuer `https://keyway.example.com`, discovery `https://keyway.example.com/.well-known/openid-configuration`, the client ID and secret, the callback above, `openid profile email`, username claim `preferred_username`, and allow local accounts. DSM 7.3 rejects the deprecated `/webman/login.cgi` callback.
4. Keep normal DSM login available and default SSO login off until a newly provisioned account has completed a full sign-in.

The NAS app can be deleted from the application directory like any other; the deletion review warns that DSM sign-in through Keyway stops (NAS accounts and sync are unaffected). **NAS 帳號** then says so and offers **重新建立 NAS 登入** under 設定, which creates the app again with the same settings. The new client has a new secret: copy it from **設定與憑證** into DSM's OIDC profile, then turn the app on.

The NAS app is created with **需要 NAS 帳號** on. An administrator can turn the same setting on for another OIDC app (its access settings in 管理主控台), for example a service that signs in with the NAS username. For those apps, `preferred_username` is the bound NAS username and `sub` remains the Keyway user ID. Consent and token issuance require an active Keyway account, the application's access role and an active NAS binding with a recorded DSM UID. The app list shows them only to people with such a binding.

OIDC covers browser access to DSM. SMB uses a separate NAS password, reachable only on your private network or VPN.

## Link existing DSM accounts

An operator can link already verified local accounts without provisioning them. Configure a dedicated connector with automatic sync off. Keep the previous directory available for sign-in. Before takeover, stop every previous writer (including manual triggers), wait for outstanding work to finish and compare UID, original source ID, memberships, effective permissions and shared folders. Keep an independent DSM login and recovery plan.

Pass a JSON array on stdin to `node apps/api/src/scripts/link-nas.ts --preview`. Use the immutable Keyway user ID obtained from the verified source mapping. Each entry must contain the original DSM name, positive UID, unique stable description and the verified existing tier. Do not infer identity from email or admin status. Keep the manifest private. Example with synthetic values:

```json
[
  {
    "userId": "3afcec6c-c072-4e72-b39f-f26976da05ba",
    "username": "alex",
    "nasUid": 1099,
    "description": "directory:329",
    "tier": "MEMBER"
  }
]
```

Repeat with `--apply` only after review. Both modes re-read DSM and compare the current email, identity and active state. A conflict stops the batch. Apply records only local links and audit events in one transaction. An exact repeat creates nothing. Neither command modifies DSM. A UID can have only one owner. Never link the connector or a built-in account.

Enable automatic sync only after verifying the links. Pending invitations keep their existing DSM access. After activation, automatic sync writes only for an email difference or explicit revocation. Disabling a user or removing NAS access expires the account. Re-enabling requires an independent DSM review and unlock. Linking and sync never change passwords, names, descriptions, groups or ACLs. The original tier is descriptive.

Active members can set or generate their own SMB password and use the Passkey vault on both linked and provisioned accounts. A confirmed change replaces the DSM local password. Update saved credentials on computers that mount the share. The previous password cannot be recovered through Keyway. Before the password-only write, Keyway checks the live DSM identity again, including the UID, account name and original description fingerprint for a linked account. A changed origin, username, UID or description stops reconciliation. Inspect the mismatch and restore the verified identity before retrying. Pause automatic sync before recovery and never run two writers together.

## Provisioned accounts and groups

- **NAS 帳號** (`/admin/nas`) shows the SSO application, the tier → DSM group mapping with account counts, the connector account and each managed account's state. A person's NAS access is set on their account page (**NAS** tab): none (default), member or administrator. Keyway administrators are not NAS administrators unless granted.
- Members join `NAS_MEMBER_GROUP` (default `keyway_members`); administrators join `NAS_MEMBER_GROUP` and `NAS_ADMIN_GROUP` (default `administrators`, DSM's built-in admin group). Create the member group in DSM first, or point the setting at a group you already use. These two are the only groups Keyway changes; other group memberships set in DSM are preserved. After changing a group setting, Keyway stops touching the old group: remove members from it in DSM if they should lose its access.
- DSM usernames have the form `<prefix><username>_<8 hex>`: `NAS_ACCOUNT_PREFIX` (default `kw_`), a normalized copy of the Keyway username (up to 17 characters) and a fixed random suffix. Renaming the Keyway account renames the DSM account with the same prefix, suffix and UID. Changing `NAS_ACCOUNT_PREFIX` applies to new accounts only; existing accounts keep the name stored in Keyway and are never renamed for it. Every operation verifies the Keyway user ID, the stored DSM UID and an ownership marker in the DSM account's description; neither the prefix nor the suffix alone is trusted.
- New accounts get an undisclosed random password and start disabled; they are enabled only after their group membership is verified. A privilege change disables the account first.
- Removing NAS access or disabling the Keyway account disables the DSM account and removes the two managed groups. The account, UID, home folder and files are kept.
- Shared-folder permissions are managed in DSM. DSM's built-in `users` group also affects effective access, so creating the member group alone is not a deny-all policy. Decide which folders the member group may use before provisioning the first member.

## Automatic reconciliation

Set `NAS_SYNC_ENABLED=true` to let the API keep DSM in line with Keyway. It defaults to `false` even when the connector is configured.

- The API checks pending work every 15 seconds and re-verifies every account every 6 hours, correcting accounts edited by hand in DSM. Failures retry after 1, 5, 15 and 60 minutes and show as an error on the NAS page.
- Only active accounts are provisioned; an invited account that has not been set up yet stays pending. Username, email, status and tier changes are applied under a per-user database lock, and unchanged accounts cause no DSM writes.
- Before the first DSM create, a separate transaction records a reservation, so a later failure cannot lose the ownership needed to revoke the account.
- If a create or rename response is lost, recovery reads one `SYNO.Core.User.list` response (at most 1,000 users) and accepts only an account whose full ownership marker, suffix and, when recorded, UID match. Anything incomplete or ambiguous fails closed with `nas_account_recovery_incomplete`.
- The worker never deletes a DSM account, file, home folder or shared-folder ACL.

## Passwords

**NAS 帳號** in the account settings (`/account/nas`) shows the person's DSM username and lets owners of active NAS accounts set or generate their own SMB password.

- Setting it requires a recent sign-in or a Passkey assertion, an active binding, the current version and a per-user rate limit.
- Passwords need 16–127 characters (at most 127 UTF-8 bytes) without control characters, a DSM strength score of 4, about 60 bits of estimated entropy, no parts of the account's name or email, and the NAS's own password policy. The browser can generate a random password. The strength check runs on the server as well.
- With a PRF-capable Passkey, the browser encrypts a copy of the password before sending it, and Keyway stores only the ciphertext; only the owner's Passkeys can open it, so the owner can reveal the password later (rate limited and audited). The stored copy is deleted when the password changes or NAS access ends.
- Passwords are sent to DSM only in HTTPS POST bodies and are never stored in Keyway, audit details or error responses. If DSM's response is lost, the result is marked uncertain and the owner is asked to verify or set a new password.

## Connector settings

Connect the NAS from **NAS 帳號** in the web (`/admin/nas`). No environment variables are needed.

1. Enter the DSM address, for example `https://nas.example.com:5001`. Keyway connects and shows the certificate's SHA-256 fingerprint, subject, issuer and validity.
2. Confirm the fingerprint. Keyway pins the leaf certificate by its SHA-256 fingerprint (trust on first use). The pin does not depend on the certificate's CA flag, so DSM's default certificate works whether it is self-signed or issued by a CA. Keyway connects without validating the chain, and each connection compares the presented leaf's SHA-256 with the pin before any HTTP request is sent; a mismatch closes the socket and fails with `nas_certificate_changed`. Chain, name and expiry are not checked on this route, so the pin is only as trustworthy as the first confirmation. Confirm the fingerprint on the DSM certificate page or through a trusted path. If the certificate later changes (for example after renewal), probe again and confirm to pin the new one. For a stricter check, use the advanced CA route below.
3. Enter the connector account and its password (16–127 characters). Use a dedicated DSM administrator for Keyway, not a personal account, and leave two-factor sign-in off for it. Keyway signs in, checks that the account is in `administrators`, and creates the member and admin groups if they are missing.
4. Save (this needs a recent sign-in). Then test the connection (**測試連線**), switch automatic sync on or off, or disconnect. Disconnecting stops sync; NAS accounts and their files stay in DSM.

The admin API is under `/api/v1/admin/nas/connection`:

- `GET` returns the state: `source` (`env`, `database` or `none`), `configured`, `editable`, the DSM address, the connector username, `passwordSaved` (never the password), the trust (`pinned` or `ca`, with fingerprint and validity), `automaticSync`, `problem`, `dsmUrl`, the `sso` values for DSM's OIDC profile (discovery URL, client ID, redirect URI, scopes, `preferred_username`), the member and admin groups, and `accountAdvice`.
- `POST /probe-certificate` with `{ origin }` returns the certificate without trusting it.
- `PUT` with `{ origin, username, password, trust }` saves. `trust` is `{ "mode": "pinned", "sha256" }` or `{ "mode": "ca", "caPem", "serverName" }`.
- `POST /test` signs in and checks the connector's standing; `DELETE` disconnects; `PUT /sync` with `{ enabled }` switches automatic sync.

Errors carry a stable `error` code (for example `nas_login_failed`, `nas_not_administrator`, `nas_certificate_changed`, `oidc_storage_key_missing`, `nas_managed_by_environment`) and a `help` text where an admin can act.

Sign-in failures map DSM's error codes to stable codes:

| DSM code      | Keyway `error`                | Meaning                                                                             |
| ------------- | ----------------------------- | ----------------------------------------------------------------------------------- |
| 400           | `nas_login_failed`            | Wrong username or password                                                          |
| 401           | `nas_account_disabled_on_nas` | The account is disabled in DSM                                                      |
| 402           | `nas_permission_denied`       | The account has no permission to sign in to DSM                                     |
| 403, 404, 406 | `nas_two_factor_required`     | DSM asks for a second factor; use a dedicated account without two-step verification |
| 407           | `nas_ip_blocked`              | DSM blocked the Keyway address (auto-block)                                         |
| 410           | `nas_password_expired`        | DSM requires a password change before sign-in                                       |

Any other DSM sign-in error falls back to `nas_login_failed`. Saving and disconnecting need a recent sign-in, and every change is audited.

**Storage.** The connection is one row in `NasConnection`. The password is encrypted with a key derived from `OIDC_STORAGE_KEY` (HKDF-SHA256, purpose `keyway.nas-connection`), the same key that encrypts application sign-in secrets. Without that key, saving fails with `oidc_storage_key_missing` before anything is sent to DSM. If the key later changes, the saved password cannot be read (`nas_secret_unreadable`) and the connection must be saved again, so keep `OIDC_STORAGE_KEY` stable.

Changes take effect without a restart. Each API process reads the saved connection at most every 30 seconds, and the process that saved a change reads it at once.

**Environment settings take precedence.** When `NAS_API_ORIGIN` is set, Keyway uses the environment settings below, the web shows them read-only (`source: "env"`, `editable: false`), and saving or disconnecting returns `nas_managed_by_environment`. Use them when the server should own the connection.

```dotenv
NAS_OIDC_CLIENT_ID=nas
NAS_DSM_URL=https://nas.example.com/
NAS_SMB_HOST=files.example.com
NAS_API_ORIGIN=https://192.168.1.10:5001
NAS_API_USERNAME=keyway_api
NAS_API_PASSWORD=<random, at least 32 characters>
NAS_API_CA_PEM=<the NAS CA certificate, newlines escaped>
NAS_API_SERVERNAME=synology
NAS_MEMBER_GROUP=keyway_members
NAS_ADMIN_GROUP=administrators
NAS_ACCOUNT_PREFIX=kw_
```

- Set `NAS_SMB_HOST` when members mount files through a different host from the DSM API. Use a bare DNS hostname or IPv4 address, without a protocol, port or path. The example displays `\\files.example.com\home`. If omitted, the mount instructions use the DSM API hostname. This optional setting also works with a connection saved in the admin UI. It does not change the browser link, API destination or TLS verification.
- Group names use letters, digits, `_`, `.` or `-` (up to 64 characters) and must differ. The prefix is a lowercase letter, up to 14 lowercase letters or digits, then `_` or `-` (for example `kw_` or `lab-`); the separator lets Keyway read an account's prefix back from its stored name.
- The connector is a dedicated DSM administrator used only by Keyway; never use a person's account.
- The web route pins the leaf's SHA-256 fingerprint and checks neither the chain, name nor expiry. The environment has no pin: without `NAS_API_CA_PEM` the connector fails closed with `nas_not_configured`.
- With `NAS_API_CA_PEM`, the TLS chain is validated against that CA and the name `NAS_API_SERVERNAME` (DSM's default certificate is issued to `synology`). Certificate validation is never disabled. Verify the CA through a trusted path before configuring it.
- Keyway connects only to `https` origins with no path, and refuses link-local, metadata, multicast, reserved and unspecified addresses. Loopback and private LAN addresses are allowed, since DSM normally sits on the private network.
- The DSM API stays on the private network; Keyway needs outbound access to it, and no public port is required.
- DSM's user and group APIs are internal, versioned interfaces rather than a stable provisioning API. Before a DSM upgrade, recheck them on a test account.

## Acceptance and rollback

- Test create, member/admin assignment, downgrade, disable, rename and password changes on a new test account first, and confirm existing DSM accounts, administrators and ACLs are unchanged.
- Verify SMB sign-in and home-folder isolation over the private network.
- Rollback keeps normal DSM login: turn off the DSM OIDC profile, set `NAS_SYNC_ENABLED=false`, and disable the connector account. Managed accounts and their files stay in DSM.

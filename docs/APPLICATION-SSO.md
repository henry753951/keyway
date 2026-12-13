# Application SSO configuration

Administrators can register OIDC clients and SAML service providers in **Application directory → Add application**. New applications remain disabled until configured and explicitly enabled. Opening an application, or editing its directory details, provides **SSO settings and credentials** for later configuration changes.

This panel manages Keyway authentication settings only. NAS account provisioning and SMB password management live in a separate [DSM integration](NAS-DSM.md); editing an application's SSO settings never modifies NAS accounts or files.

## OIDC

1. Choose OIDC, enter the application's actual redirect URI, and select its client authentication method. HTTPS callbacks must match exactly; HTTP is limited to loopback development. Wildcards and embedded credentials are rejected.
2. Leave Client ID empty to generate a dedicated identifier, or provide the intended identifier explicitly. The identifier and protocol type are immutable after creation.
3. Save the application. Copy the issuer, discovery URL, public JWKS URL, Client ID, allowed scopes, signing algorithm, callback URLs and client authentication method from its SSO panel.
4. Confidential clients use **Verify identity and view secret**. Configure that secret in the relying party's backend. Public clients use PKCE without a secret and cannot receive refresh tokens.
5. Configure the relying party, enable the application, and verify its actual authorization flow with an authorized account.

All OIDC clients use Authorization Code. PKCE S256 is enabled by default and strongly recommended; administrators can disable it per confidential client with exact HTTPS callbacks for compatibility. Public clients always require PKCE. An omitted setting keeps PKCE required, including existing database records and deployment clients. The `profile` scope supplies `preferred_username`; `sub` remains the immutable Keyway user ID. Selecting RS256 requires an RSA signing key in the identity service's configured JWKS; ES256 requires an EC key. The UI does not create or export global OIDC signing private keys.

For Synology DSM, use the callback shown by its own SSO settings. DSM 7.3 rejects the deprecated `/webman/login.cgi` callback; configure the DSM origin itself (for example `https://nas.example.com/`) and verify the actual authorization request. DSM's own OIDC client may omit PKCE, which is why the per-client PKCE exception exists. The NAS client is managed from the NAS page rather than this panel; see [Synology DSM integration](NAS-DSM.md). Keep ordinary DSM login available during rollout.

### Clients that read email from the ID token

By default a code flow client reads email from UserInfo. If a relying party requires
verified email directly in its signed ID token, set the private deployment variable
`OIDC_ID_TOKEN_EMAIL_JSON` on all replicas. For example:

```json
[{"applicationId":"99c40dbe-a71b-4408-971f-35ce30da4e19","clientId":"example-client"}]
```

Use an operator-managed application with an explicit client scope containing
`email`. Both identifiers must match the same entry. The current token request
must have the granted `email` scope, and the account's current email must be
verified. Only then are `email` and `email_verified: true` added. An unverified
address, a changed binding, a transfer to a member or team, or a NAS-bound
application gets no additional claims. Existing UserInfo behavior is unchanged.
Removing the entry stops future inclusion. Already issued tokens remain valid
until expiry. Treat the signed token as personal data and keep it out of logs.

## SAML

1. Export the relying party's SP metadata XML and import it when registering the application.
2. Choose the NameID value: immutable Keyway subject, username, or email. Enable assertion encryption only when the SP metadata includes an encryption certificate.
3. Download the application's IdP metadata and public PEM certificate, or copy its Entity ID and HTTP-Redirect SSO URL into the relying party.
4. Configure the relying party to trust that certificate, enable the application, and verify a signed login request and response.

New applications receive an individual RSA-3072 signing key and a self-signed certificate valid for 365 days. The panel shows its SHA-256 fingerprint and expiration date. Private keys remain encrypted on the backend and are not downloadable. SAML uses public certificates rather than OIDC client secrets.

SP metadata must contain one SP entity, signed AuthnRequests, a signing certificate with an RSA key of at least 2048 bits, and one exact HTTPS HTTP-POST ACS (loopback HTTP is permitted for development). External entities and DTDs are rejected; imported metadata does not trigger network discovery. Requests use HTTP-Redirect and RSA-SHA256; responses use HTTP-POST. SAML Single Logout is not implemented.

Some DSM configurations may not provide signed AuthnRequests. Check the installed DSM's capabilities before choosing SAML; Keyway does not silently relax signature validation for compatibility.

## Secrets, rotation and revocation

- Configuration reads contain no plaintext secrets or signing private keys. Secret reveal and credential changes require an active `admin` session, same-origin requests, and identity verification within five minutes. The dashboard uses the existing re-verification dialog when needed.
- Confidential OIDC secrets can be viewed again through an audited backend request. Plaintext is held only in the open component, hidden after 60 seconds or when the window loses focus, and excluded from Query caches, persistent browser storage, URLs and audit details. Clipboard contents are outside that automatic cleanup.
- Rotation replaces the credential immediately. Update the relying party with the new secret or certificate; there is no overlap period. Only the selected application changes. Previously issued OIDC artifacts fail their configuration-version check; ongoing requests are bound to the version they observed.
- Revocation removes private material, disables the application, blocks new authentication and stops managed metadata from being served. It does not terminate sessions already owned by another application or remove NAS accounts. Previously issued signed ID tokens remain verifiable until their expiration; the relying party must enforce its own session lifecycle.
- To recover after revocation, generate a new credential, update the relying party, then explicitly enable the application. Editing and saving configuration can also generate missing private material, but never automatically enables a revoked application.
- Sensitive operations are limited to ten per administrator per minute across API replicas. Configuration writes use a version and an application-specific database lock; stale edits return `409 sso_version_conflict`. SAML changes cancel pending requests for that application.

## Runtime and deployment

`OIDC_STORAGE_KEY` must decode to 32 bytes. An application-specific key is derived with HKDF-SHA256 and used with AES-256-GCM. Preserve this root key with encrypted recovery material alongside database backups; restoring the database alone does not recover secrets. Changing the root key requires deliberate re-encryption or rotation of all affected credentials and OIDC artifacts.

OIDC also requires the configured issuer (`OIDC_ISSUER`), cookie keys (`OIDC_COOKIE_KEYS`) and signing JWKS (`OIDC_JWKS_JSON`); `scripts/generate-env.mjs` generates all of them. They are one group: with only some of them set, or one malformed, Keyway refuses to start and lists each key to fix. `OIDC_STORAGE_KEY` is needed whenever `OIDC_ISSUER` or `SAML_ISSUER` is set, because it encrypts each application's sign-in secrets. The OIDC provider listens on `OIDC_PORT` (3002) and the SAML listener on `SAML_PORT` (3003). The SAML listener uses `SAML_ISSUER`, falling back to `OIDC_ISSUER` when started by the server. The API image includes OpenSSL and the XML schema validator. The bundled Traefik configuration (`deploy/traefik/keyway.yaml`) routes the OIDC paths and `/metadata` and `/sso/` to their listeners on the Keyway host.

SAML service providers exist only as application settings; there is no deployment-wide SP list or signing key. Keep imported SP metadata under the dashboard's 12,000-character limit. OIDC clients declared in `OIDC_CLIENTS_JSON` remain the fallback until that application is saved through the UI. First save preserves the existing secret unless rotation is requested. Other clients are not migrated automatically. Saving a managed application's settings supersedes its deployment configuration; revocation cannot fall back to the old deployment credential.

## Targeted verification

The integration check refuses non-loopback database endpoints and runs only against the fresh database `scripts/test-integration.sh` creates and migrates for it in a throwaway container:

```sh
bun run test:integration application-sso
```

It checks authorization and recent verification, same-origin protection, encrypted storage, absence of secrets in lists and audits, version conflicts, runtime client rotation and revocation, concurrent credential changes, unaffected environment-declared clients, and a signed managed SAML round trip. It cleans up only the records it creates.

## Existing local accounts

For a centrally managed OIDC application with neither a person nor a role as owner, set
`OIDC_ACCOUNT_MAPPINGS_JSON` in the API's private runtime environment. Each entry binds a
client ID and the immutable application UUID. Within it, identify users by UUID, never by
a mutable email address. Example with fictitious IDs:

```json
[{
  "clientId": "example-storage",
  "applicationId": "23444c0c-6170-41e4-aab1-fdd71678a325",
  "groupRules": [{"role": "team:14ab37ff", "group": "users"}],
  "accounts": [{
    "userId": "8bcb00af-1347-4f42-b604-ad1c705698bc",
    "username": "existing-name"
  }]
}]
```

A mapped client receives username and groups in its signed ID token under openid.
UserInfo also maps preferred_username under profile. The subject stays the Keyway UUID.
Use groupRules once per application. Only groups matching current role keys are sent.
Losing a role removes that group from subsequent claims. Losing the last admitting
role denies access. A platform administrator has no implicit group grant.
For destinations using a separate membership writer, specify groupRules as an empty
array and disable destination-side replacement. Existing per-account groups remain
strict requirements and cannot be mixed with application rules. A missing account,
stale binding or user-owned app denies access. Normal app access rules still apply. This does not provision, rename,
or delete local accounts. Do not combine this with managed NAS provisioning. Keep the
mapping in a secret store, configure all replicas identically, then restart them together.
Removing the setting restores ordinary OIDC behavior. Disable the client before removing it.

### Member application consent

A person signing in to a member-owned OIDC client first reviews its owner and
requested information. A changed owner or additional scopes require new consent.
Choose 個人資料 → 授權的應用 to revoke. Subsequent UserInfo and token requests
require current consent. A downstream application can still hold a session or a
previously issued signed ID token until its own expiry. Deployment-configured and
administrator-managed clients continue to use the organization's access rules.

## Ownership and access

Use a team as the owner when several members maintain an application. Members
need application management access and the owning role. Removing that role
ends their management access. Ownership does not grant sign-in or directory
visibility. Move applications to another owner before deleting a team.

An unassigned application stays under administrator control. Assigning a
person or a team to a client with deployment account mappings blocks mapped
sign-in. Return it to central management before relying on those mappings.
A route and its sign-in application must have the same owner before linking.
Transferring either one transfers both. For team-owned clients, consent is
bound to the team's ID. A non-administrator team receives only admitting roles.

## Route lifetime

Omit the lease when creating a permanent route. Set `lease` to `temporary`
only for disposable routes. Send POST requests to
`/api/v1/admin/app-routes/{id}/heartbeat` every 30 seconds. After two minutes
without a heartbeat the lease expires and the cleanup job removes the route
and its directory entry. A separate linked sign-in application survives.
A `service` lease records the last heartbeat without automatic removal.
The lease kind is chosen at creation and cannot be changed by an edit or undo.

## Optional route zones

Single-level names remain the default. Upgrade every gateway agent before enabling
`APP_ROUTE_ZONES_ENABLED=true`. Existing routes keep their shared names. New
routes, even those created by administrators, default to the personal zone.

| Zone | Example | Configuration |
| --- | --- | --- |
| Personal | docs.alex.apps.example.org | Member prefix under the public or internal suffix |
| Shared | docs.apps.example.org | Administrator selection, optional exact custom host |
| Management | console.ops.example.org | Separate APP_ROUTE_INFRA_SUFFIX, WAN, member sign-in required |

The operator provisions DNS and certificates. A wildcard for *.apps.example.org
does not cover docs.alex.apps.example.org. Provision the additional names before
releasing traffic. Use the account page to preview all addresses that move with a
prefix. Update callback URLs, links, DNS and TLS with the application owner.
A prefix is retained on deletion until an administrator releases it. Inspect DNS
and any remaining applications first. Turning zones off withdraws personal and
management routes instead of serving them at a shared address.

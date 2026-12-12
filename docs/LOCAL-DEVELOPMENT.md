# Local development

Keyway pins Node.js 24.20.0 and Bun 1.4.4 in `mise.toml`. Bun manages dependencies; the API runs on Node.js. Run every command from the repository root unless it says otherwise.

## Setup

Use Docker Compose for PostgreSQL and the test services. The SAML implementation
calls `xmllint` for XML validation, and certificate operations use `openssl`.
Check that both are on the API process's path before exercising those flows.

```sh
mise trust && mise install
test -f .env.local || cp .env.example .env.local   # then set the placeholder passwords and secrets
docker compose -f compose.dev.yml --env-file .env.local up -d
bun install --frozen-lockfile
bun run db:generate
bun run db:deploy
```

`compose.dev.yml` starts only PostgreSQL on `127.0.0.1:55432`. `.env.local` is ignored by Git; never put production credentials in it. Use `localhost` consistently in `PUBLIC_ORIGIN`, browser URLs and OIDC redirects, because Passkeys and cookies are bound to the exact host.

Optional features stay off until their variables are set (see the comments in `.env.example`). To get OIDC, gateway, MFA or Web Push secrets, generate separate development values. Write the output into a private local file, copy only the settings you need into `.env.local`, and remove the temporary file afterwards. Keep the local database and origin settings.

```sh
umask 077
node scripts/generate-env.mjs --host keyway.example.com --apps apps.example.com --email you@example.com --dns cloudflare > .env.generated
```

## Run

Start each process in its own terminal:

```sh
bun run dev:api                                         # API on 3001; OIDC on 3002 and SAML on 3003 when OIDC_ISSUER / SAML_ISSUER are set
cd apps/dashboard && bun run dev --port 5174 --strictPort   # dashboard, proxies /api to 3001
bun run dev:inventory                                   # only for GitHub organization sync
```

The API's watch mode does not reload `.env.local`; restart it after changing the environment.

| Service        | URL                                                      |
| -------------- | -------------------------------------------------------- |
| Dashboard      | <http://localhost:5174>                                  |
| API health     | <http://127.0.0.1:3001/health>                           |
| OIDC discovery | <http://localhost:3002/.well-known/openid-configuration> |
| SAML metadata  | `http://localhost:3003/metadata/<slug>`                  |

## First administrator

On an empty database, create the first administrator. The command prints a one-time invite link (valid for 7 days); open it to add a Passkey or link GitHub / Discord.

```sh
node --env-file=.env.local apps/api/src/scripts/bootstrap.ts admin admin@example.test "Local Admin"
```

`--add-admin` before the arguments adds another administrator to a non-empty database. Further accounts are created in the dashboard, which also hands out invite links.

Sign in with a Passkey or set up an authenticator before testing administrator
writes. Creating administrators, changing system roles or account status,
editing teams and resetting MFA require a Passkey or TOTP check within five
minutes. See [administrator verification](GROUP-SYNC.md#administrator-verification).

GitHub and Discord sign-in need their own development OAuth apps with the callbacks `http://localhost:5174/api/v1/auth/oauth/github/callback` and `http://localhost:5174/api/v1/auth/oauth/discord/callback`.

## Mail

Email sign-in codes and mailed invite links stay off until mail is configured. To try them
locally, run [Mailpit](https://mailpit.axllent.org/) and point Keyway at it in `.env.local`:

```sh
docker run -d --rm --name keyway-mailpit -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 axllent/mailpit
```

```sh
SMTP_URL=smtp://127.0.0.1:1025
MAIL_FROM="Keyway <keyway@example.test>"
```

Restart the API, then read the messages at <http://127.0.0.1:8025>. Production uses
`RESEND_API_KEY` or a real `SMTP_URL` instead.

When an administrator edits an account's email address, the change takes effect
immediately. With Mailpit configured, look for the notice in the old address's
inbox. The new address gets no confirmation request. Verify that its OIDC
`email_verified` claim stays false until the owner proves access.

## Tests and checks

Run focused checks during development. For the full PR checks, run `mise run ci`
from the repository root.

```sh
bun run test                          # API unit tests
bun run test:integration              # API integration tests (scripts/test-integration.sh)
bun run test:e2e                      # apps gateway end to end with Traefik (scripts/test-e2e.sh)
bun run --cwd apps/dashboard test      # dashboard tests
bun run check                         # audit, format, lint, types and unit tests
```

The [CI workflow](../.github/workflows/ci.yml) runs on pull requests, pushes to
`main` and manual dispatch. Its single `verify` job runs `mise run ci`. The
[script](../scripts/ci.sh) installs locked dependencies, generates the Prisma
client, runs `bun run check`, builds the dashboard, runs the integration suite
and tests the gateway with Traefik v3.7.13 and v3.6.10. It removes the temporary
test project and volumes on exit. Verify the production images and the full
Compose startup separately when changing the release configuration.

`scripts/test-integration.sh` starts throwaway PostgreSQL (and RustFS for the icon tests) from `test/compose.yml` on loopback ports Docker picks, so it runs alongside the dev database. The committed migrations are applied once to a template database; every test file then gets its own copy, passed in `DATABASE_URL`. The runner also names it in `KEYWAY_TEST_DATABASE`, and the tests refuse any other database or a non-loopback host. Files run in parallel, as many at once as there are CPUs (at most 8); `-j N` or `KEYWAY_TEST_JOBS=N` changes that. Pass test names to run only some (`bun run test:integration oidc-flow`); a failing file's output is printed after the run. The databases are dropped at the end; the containers keep running for the next run (`docker compose -p keyway-test -f test/compose.yml down` stops them). Set `KEYWAY_TEST_PROJECT` to keep a second checkout's containers apart.

`scripts/test-e2e.sh` runs `apps/api/test/apps-gateway.e2e.ts` against PostgreSQL from the same compose project. The check itself starts, restarts and removes its Traefik and nginx containers on a Docker network of its own, so it needs Docker but nothing else running. `GATEWAY_E2E_TRAEFIK_IMAGE=traefik:v3.6.10` runs it against the older supported Traefik.

After changing API schemas, run `bun run openapi`; never edit the generated contract by hand.

### Token rotation

A signed-in owner can rotate a personal gateway token or API token. An
administrator can rotate service tokens, and a route manager can rotate a
service token bound solely to that route. Rotation requires recent verification.
The previous secret works for one hour by default. Choose 0–24 hours, then end
the overlap early with POST to the token's `revoke-previous` endpoint. This
leaves the current secret and its scopes unchanged. A missing or expired overlap
returns 409 with `no_previous`. A second rotation replaces the previous overlap.
Each account has 30 rotation and early-revocation requests per hour combined.

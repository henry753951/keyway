# Keyway

Keyway is a self-hosted sign-in hub for a small organization: one account per person, single
sign-on into your apps, and a gateway that puts a sign-in in front of apps that have none.
It runs on one host with Docker Compose.

The interface is in Traditional Chinese (繁體中文) and works the same on phone and desktop.

## Features

- **Invite-only accounts.** An administrator creates an account and shares a one-time invite
  link valid for seven days. The recipient opens it to set up their first sign-in method.
  To onboard an existing directory, [preview a pending-account import](docs/IMPORT.md) and review the [account lifecycle](docs/ACCOUNT-LIFECYCLE.md)
  before issuing invitations.
- **Passwordless sign-in.** Passkeys, GitHub and Discord, plus 8-digit email codes when mail is
  set up. TOTP authenticators and recovery codes as a second step.
- **Optional mail** through [Resend](https://resend.com) or SMTP. Without mail, share
  invitation links privately and use a Passkey or configured OAuth provider to sign in.
- **Single sign-on.** An OIDC provider and a SAML identity provider. Each app gets its own client,
  with its own access rules. [Map existing usernames and groups](docs/APPLICATION-SSO.md)
  per application. [Team roles](docs/GROUP-SYNC.md) can restrict sign-in independently
  of which apps appear in the directory.
- **App directory.** Bookmarks, single sign-on apps and protected self-hosted services, with icons,
  categories and per-role visibility.
- **Apps gateway.** Publish an internal service as `<name>.<your apps domain>` behind Traefik. The
  gateway agent checks every request from memory (no API call per request), and routes can be
  public, sign-in only or limited to roles. Apps can read who signed in from a signed
  `X-Keyway-Identity` header ([docs](docs/GATEWAY-IDENTITY.md)).
- **Access tokens** for scripts and services that call protected routes.
- **Personal API tokens** (`kwp_…`) for scripts that call the Keyway API: scoped, at most a year,
  never with administrator rights ([docs](docs/API-TOKENS.md)).
- **Synology NAS accounts.** Keyway can create and manage DSM accounts for members and sign them in
  with OIDC ([docs](docs/NAS-DSM.md)).
- **GitHub organization sync.** Keep organization membership and an admin team in step with Keyway
  roles ([docs](docs/PROVIDER-INVENTORY.md)).
- **Admin console.** Accounts and roles, the app directory, routes, NAS accounts, tokens and an
  audit log.
- **Notifications.** An [in-app inbox and Web Push](docs/NOTIFICATIONS.md), with
  notification history by channel. Members can post announcements to selected roles
  or people up to five times a day each, with a shared daily limit of 60. Administrators
  can address everyone and pin posts, with separate limits of ten per hour and thirty
  per day per administrator.
- **Optional [service status](docs/SERVICE-STATUS.md).** Members see the current state
  of services designated for them. Administrators can inspect latency, history and
  incidents from an existing Prometheus setup.
- **API docs** at `/api/docs`, generated from the same OpenAPI contract the dashboard uses and
  grouped by category, with each operation's callers, API-token scope and rate limits.

## Quick start

You need a Linux host with Docker Compose, a domain whose DNS you control, and a DNS provider that
[Traefik supports](https://doc.traefik.io/traefik/https/acme/#providers) for the wildcard
certificate of the apps domain.

1. Point DNS at the host: `keyway.example.com` and `*.apps.example.com`.
2. On a new installation, generate the configuration once. Keep an existing `.env`
   when updating. Regenerating it replaces the installation's keys.

   ```sh
   umask 077
   node scripts/generate-env.mjs --host keyway.example.com --apps apps.example.com \
     --email you@example.com --dns cloudflare > .env
   ```

   `--dns` is required: your DNS provider's code as [lego](https://go-acme.github.io/lego/dns/)
   lists it, e.g. `cloudflare` or `route53`.

   If Node.js is unavailable on the host, use this command instead.

   ```sh
   umask 077
   docker run --rm -v "$PWD:/w:ro" -w /w node:24.20.0-alpine \
     node scripts/generate-env.mjs --host keyway.example.com --apps apps.example.com \
     --email you@example.com --dns cloudflare > .env
   ```

3. Put your DNS provider's credentials in `acme.env` (only Traefik reads it), named as
   [lego](https://go-acme.github.io/lego/dns/) lists them, e.g. `CF_DNS_API_TOKEN=…`.
4. Start everything:

   ```sh
   docker compose up -d --build
   ```

   Keyway checks `.env` when it starts. Optional features come in groups (GitHub or
   Discord sign-in, mail, the sign-in human check, icon uploads, NAS); fill in a whole group or
   leave all of it out.
   A half-filled group stops startup with a list of the missing keys and how to fix each.

5. Create the first administrator. Keyway prints an invite link; open it to set up a Passkey:

   ```sh
   docker compose run --rm api node apps/api/src/scripts/bootstrap.ts admin you@example.com "Your Name"
   ```

   Keep the invitation link private. After activation, sign in with the Passkey.
   Add a second administrator with `bootstrap.ts --add-admin …` or through the admin
   console. Verify that both can sign in and complete administrator verification.

Back up `.env` separately from the database and protect both backups. Restoring
encrypted data requires the original keys. Keep `acme.env` private as well.

### What runs

| Service         | Role                                                                            |
| --------------- | ------------------------------------------------------------------------------- |
| `traefik`       | TLS (Let's Encrypt) on ports 80/443; routes Keyway and your apps                |
| `dashboard`     | The web app (static files behind nginx)                                         |
| `api`           | API, OIDC provider and SAML identity provider                                   |
| `gateway-agent` | Writes Traefik's app routes and answers its access checks                       |
| `postgres`      | Data, on an internal network only Keyway's processes join                       |
| `migrate`       | Applies database migrations before the API starts                               |
| `inventory`     | Optional GitHub organization sync: `docker compose --profile github-sync up -d` |

Compose uses Traefik v3.7.13. The optional inventory worker needs outbound HTTPS
to the GitHub API and access to the private database network. Give it only the
database and GitHub sync variables listed in the Compose service.

Keyway's own Traefik routes are in `deploy/traefik/keyway.yaml`. Traefik picks up edits to it
within a few seconds, without a restart.

Routes can never point into Keyway's own Docker network. Add other ranges with
`GATEWAY_BLOCKED_CIDRS` in `.env`. Optional settings (mail, GitHub/Discord sign-in, icon storage,
NAS, GitHub sync) are listed at the end of the generated `.env`.

### Updating

Back up the database and configuration first. Before upgrading an existing site,
make sure administrators have a working Passkey or authenticator. Sessions created
before strong verification was recorded need a fresh check for administrator writes.

```sh
git pull --ff-only
docker compose up -d --build
```

Migrations run automatically before the new API starts. Use `docker compose ps`
to check service health, then verify sign-in and application access. For a customized
fork, follow the [upstream synchronization procedure](CONTRIBUTING.md) before
updating your deployment checkout.

## Development

See [Local development](docs/LOCAL-DEVELOPMENT.md). In short: Node.js 24 and Bun (pinned in
`mise.toml`), PostgreSQL from `compose.dev.yml`, `bun run dev:api` and the dashboard's
`bun run dev`.

| Path                     | What it holds                                          |
| ------------------------ | ------------------------------------------------------ |
| `apps/api/src/features/` | API features: sign-in, accounts, apps, gateway, NAS, … |
| `apps/api/src/idp/`      | OIDC provider and SAML identity provider               |
| `apps/dashboard/`        | React/Vite dashboard and its generated API types       |
| `prisma/`                | Database schema and migrations                         |
| `deploy/`                | Traefik routes and nginx configuration for Compose     |
| `examples/`              | Apps that read the identity header                     |
| `scripts/`               | `.env` generator and the integration test runner       |

| Command                             | Purpose                                                          |
| ----------------------------------- | ---------------------------------------------------------------- |
| `mise run ci`                       | Run the full PR checks, including both Traefik versions           |
| `bun run check`                     | Audit, format, lint, types and unit tests (API and dashboard)    |
| `bun run test:integration`          | Integration tests against throwaway PostgreSQL and S3 containers |
| `bun run test:e2e`                  | Apps gateway end to end with Traefik and nginx in Docker         |
| `bun run openapi`                   | Regenerate the OpenAPI document and dashboard types              |
| `bun run db:migrate -- --name NAME` | Create a migration                                               |

Run `bun run openapi` after editing the Zod contracts. Keep both OpenAPI documents
and the dashboard's generated TypeScript and Zod files in sync.

## Security notes

- Creating administrators, changing account status or system roles, managing team
  roles and resetting MFA require a browser session verified with a Passkey or TOTP
  in the past five minutes. The final active administrator outside recovery cannot
  be disabled, demoted or put into recovery.
- After an administrator resets MFA, register a Passkey or confirm an authenticator.
  Sign in again to leave the restricted recovery session.
- A recently verified administrator can change a sign-in address immediately. Keyway
  sends no confirmation request to the new address. OIDC `email_verified` stays
  false until the person proves access to that address. Keyway revokes outstanding
  invitations mailed to the old address and attempts to notify it when mail is
  configured. Failure to send that notice does not undo the change.
- An account always keeps a way to sign in: without mail, the last Passkey or linked account
  cannot be removed; with mail, an email code to the account's own address also counts.
- Email codes are 8 digits, valid 10 minutes, at most 5 tries, one a minute and ten a day per
  account; the response never says whether an account exists.
- Personal API tokens are kept as hashes, shown once and always expire. They never carry
  administrator rights or count as a re-verification, and sign-in, Passkey, account security,
  token management and administration refuse them.
- The second sign-in step allows five attempts per challenge and ten failed codes
  per account per hour across challenges. OAuth starts are limited to 30 per source
  in ten minutes. Passkey sign-in options allow 600 per source per minute.
- Keyway checks the current session and application access on OIDC token refresh
  and UserInfo requests. Already issued signed tokens and downstream application
  sessions can remain valid until their own expiry.

### Sign-in protection

Email sign-in slows down scripts without locking people out:

- **Blocks.** Past the per-address limits on sending and entering codes, an address is blocked
  for 15 minutes, then 1 hour, then 24 hours within a day. After ten wrong codes in an hour for
  one typed email or username, that account waits the same way. A blocked start gets the usual
  answer and no code, so nothing is revealed. Blocks expire by themselves and are audited.
- **Trusted networks.** Administrators can exempt specific networks from the
  email sign-in address limits, address blocks and human check. Account limits still
  apply. No networks are trusted by default.
- **Human check (optional).** With Cloudflare [Turnstile](https://developers.cloudflare.com/turnstile/)
  keys set, the email step runs an invisible check and opens a small dialog only when Cloudflare
  wants a click. A pass covers that browser for 10 minutes, and a browser that has signed in
  before skips it for 180 days. If Cloudflare cannot be reached, sign-in goes on under limits
  three times stricter. Passkeys and GitHub / Discord never ask for it.

To turn the human check on, create a Turnstile widget for your Keyway host in the Cloudflare
dashboard and set both keys in `.env`, then restart the API:

```sh
TURNSTILE_SITE_KEY=…
TURNSTILE_SECRET_KEY=…
```

Leave both unset and there is no check and no Cloudflare script on the sign-in page. Current
blocks (with 解除), trusted networks and the limits are in 管理主控台 › 登入防護.

Report vulnerabilities privately to the maintainers rather than in a public issue.

## License

[GNU Affero General Public License v3.0](LICENSE). If you run a modified Keyway for others,
you must offer them its source.

The shared React UI sources in `apps/dashboard/src/ui` use the repository license
and dashboard dependencies. They require no private registry.

For a deployment, build from a clean public commit. Set the dashboard build argument
`VITE_KEYWAY_SOURCE_URL` to that revision's public HTTPS source URL, including any
fork changes. Use a URL that works without authentication and never put credentials
in it. The sign-in page and account page link to the source and the browser build's
third-party notices. The API image includes the project license and installed
dependency files. Preserve applicable notices when redistributing images.

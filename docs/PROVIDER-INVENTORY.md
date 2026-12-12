# Provider synchronization

Keyway can be the source of a GitHub organization's membership and of one administrator Team. Owner-linked GitHub sign-in identities supply stable GitHub user IDs. It runs in a separate inventory worker; provider sign-in secrets (`GITHUB_CLIENT_*`) are separate from these credentials.

## Data flow

1. An administrator requests refresh or the configured schedule becomes due.
2. PostgreSQL serializes requests and retains one active job.
3. A separate Node worker claims a two-minute lease and reconciles/reads provider APIs within a 90-second deadline.
4. Only a complete, validated observation replaces the saved snapshot. An expired lease cannot overwrite a newer result.
5. The dashboard reads PostgreSQL observations through authenticated admin APIs. It polls the local job overview while a job is active and the page is visible; it never calls provider APIs.

The worker processes one job at a time. Each reconciliation/collection is capped at 100 requests, 2 MiB per response and 5,000 projected rows. GitHub pages contain at most 100 items; member and Team reads must all succeed. Failure retains the last complete snapshot. Temporary failures retry up to three attempts, including lease recovery. Rate-limit cooldown follows Retry-After or the provider reset time, bounded to 24 hours.

## Credentials and schedule

No provider credential is shipped. Without credentials, the source displays its configuration state and refresh is rejected. `SYNC_INTERVAL_MINUTES=0` is manual-only; automatic refresh accepts intervals from 15 to 1,440 minutes.

| Variable | Purpose |
| --- | --- |
| `SYNC_GITHUB_ORG` | Target organization login; required when any GitHub value is set |
| `SYNC_GITHUB_APP_ID` | Dedicated organization GitHub App ID |
| `SYNC_GITHUB_INSTALLATION_ID` | Installation on that organization |
| `SYNC_GITHUB_PRIVATE_KEY_PEM` | Private App signing key; literal or escaped PEM newlines |
| `SYNC_GITHUB_MEMBERSHIP_ENABLED` | Set `true` for Keyway-to-GitHub reconciliation (needs all GitHub values); default `false` |
| `SYNC_GITHUB_ADMIN_TEAM` | Optional Team slug that Keyway administrators join (for example `administrators`) |
| `SYNC_INTERVAL_MINUTES` | `0` (manual only, the default) or 15–1,440 |

Configure GitHub organization **Members: write**, without repository content permissions or webhook subscriptions. The server verifies the installation belongs to the configured organization and narrows installation tokens to Members write for reconciliation, or read for inventory-only mode. App signing keys have no scheduled expiry; installation tokens remain short-lived and are renewed per job. Social-login client secrets are not inventory credentials.

Store credentials in the ignored `.env.local` or the deployment's private `.env`, never in Git or build arguments. Give the inventory worker only `DATABASE_URL` and the `SYNC_*` variables; it needs no OIDC, session or S3 secrets. Changes to the configured organization require an explicit operator review; existing snapshots are never silently reassigned to another organization.

## Grant ownership and revocation

Only active accounts (invite accepted) with owner-linked GitHub identities are eligible. Organization invitations use the stable ID and ordinary-member role. The owner accepts the invitation before Team grants begin. Keyway `admin` maps to membership of `SYNC_GITHUB_ADMIN_TEAM`; it never grants Owner or maintainer. Disabling an account, unlinking GitHub or removing the admin role removes only grants recorded as Keyway-owned. Pre-existing organization/Team membership is never adopted.

Every mutation rechecks the current binding, user status, roles and job lease. The durable `GithubGrant` ledger and audit records retain the intent before the provider call and ownership only after successful acknowledgement. An interrupted addition is settled on the next run from GitHub's actual state: absent → the intent is cleared and re-applied normally; present as exactly what Keyway creates (a `direct_member` invitation created no earlier than the recorded intent, allowing 5 minutes of clock skew, a plain org member, or a plain Team member) → `owned`; anything else (org admin/owner, another invitation role, an older invitation, a Team maintainer) → `review`, which is never changed by Keyway and blocks writes for that identity only. A `review` grant clears itself once the external access disappears; an administrator may also delete the `GithubGrant` row (leave it unmanaged) or mark it `owned` after confirming Keyway created it. Otherwise ownership is never claimed simply because access exists. Removals are idempotent. Manual Owner/maintainer promotions remain unchanged and appear in the review count. GitHub organization membership removal also removes its Team/repository access; this is applied only to members invited by Keyway.

## Development

```sh
bun run dev:api
bun run dev:inventory
```

The dashboard development server reaches the API through its `/api` proxy. Start the inventory worker separately; in production it runs as `bun run start:inventory` beside the API. Use separate development credentials and a test organization.

## API and acceptance

- `GET /api/v1/admin/sync`: configured-source state, latest complete observations and the latest 50 jobs.
- `GET /api/v1/admin/sync-jobs`: the same stored job list.
- `POST /api/v1/admin/sync/{provider}/refresh`: admin/session and same-origin protected enqueue; active requests deduplicate; cooldown returns 429.

OpenAPI and dashboard DTOs are generated from the API schemas. The isolated PostgreSQL check covers concurrent enqueue, cooldown, failed-snapshot preservation, lease ownership and unchanged account/identity records. Provider fixtures cover pagination, Team associations and read-only requests. The outbound integration check also covers verified IDs, ordinary invitations, admin Team grants, preserved external members, managed-only revocation, lease loss and unknown write results. Passing fixtures is not evidence of provider connectivity; check a live refresh against a test organization.

Primary references: [GitHub members](https://docs.github.com/en/rest/orgs/members) and [installation tokens](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app).

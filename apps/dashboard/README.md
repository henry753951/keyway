# Keyway dashboard

The Keyway web app: a React, TypeScript, Tailwind and Vite SPA. It only calls the Keyway API through same-origin `/api/v1` requests and holds no database, provider credentials or infrastructure access. Phone and desktop get the same app-like UI: grouped lists, drill-in pages on phones, a fixed sidebar with split view on wider screens.

## Local development

Dependencies are declared here and locked in the workspace root `bun.lock`. From this directory:

- `bun run dev --port 5174`: Vite dev server. It proxies `/api` to `http://127.0.0.1:3001`; set the API's `PUBLIC_ORIGIN` to `http://localhost:5174` so origin checks match.
- `bun run build`, `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run test`.

`.env.development` holds the local, non-secret issuer origins (`VITE_OIDC_ISSUER_ORIGIN`, `VITE_SAML_ISSUER_ORIGIN`) a sign-in may continue to. Without build-time overrides the browser uses its own origin for OIDC and the OIDC origin for SAML. For a split deployment set the corresponding public issuer origins as Docker build arguments or Vite environment variables. Only recognized continuation routes on those origins are accepted. Values embedded in a browser build are public.

## Structure

```
src/
  main.tsx            entry
  app/                app.tsx (session, routing), routes.ts, navigation.ts, components/ (shell, brand)
  components/         ui/ (shadcn on Radix), inset groups, page layout, dialogs, lists
  ui/                 shared React components, styles and tokens shipped in this repository
  hooks/ lib/         use-resource, use-list-query, use-now; cn, format-date, return-to, audit labels
  api/                API client and parsers; schema.gen.ts is generated from the API's OpenAPI contract
  styles/             design tokens (globals.css) and the shared dialog surface (dialog.css)
  features/<name>/    auth (sign-in, invitations), apps, account (profile, security, re-verification),
                      users, catalog / applications / app-routes, nas, access-tokens, api-tokens, notifications,
                      integration-docs, service-status, operations (roles, GitHub sync, audit)
public/               keyway-mark.svg, the installed-app icons and the Web Push service worker
```

## Sign-in and invitations

Administrators create accounts and share a one-time invitation link (`/invite/<token>`) privately or by email when mail is configured. The recipient can set up a Passkey or link a configured GitHub or Discord account. With mail enabled, existing accounts can also sign in with an eight-digit email code. An enrolled authenticator adds a second step to email and OAuth sign-in.

Administrators can change a sign-in address after recent verification. The change takes effect immediately. Keyway clears the verified flag, revokes pending invitations mailed to the old address and, when mail is configured, attempts to notify that address. The new address receives no confirmation request.

An administrator can also issue a one-time link to add a sign-in method for an active account that lost every way in. That needs a recent re-verification.

## Confirmations and re-verification

Dialogs share one surface (`src/styles/dialog.css`): a borderless card on desktop and a bottom sheet with safe-area padding on phones. The friction matches the consequence:

- **None** for undoable or unsaved changes.
- **Confirm** (`ConfirmDialog`) for actions limited to the named item: revoke, sign out, disable or regenerate.
- **Review and hold** (`DeletionReview` with `HoldButton`) for deletions that take other data with them. Remove references from application access, directory visibility, links and announcements before deleting a team role.

General re-verification (`features/account/reauth`) offers a Passkey first when available. Other options depend on the account and deployment.

Creating administrators, editing team roles or membership, changing account status or system roles, and resetting MFA require a Passkey or authenticator code within five minutes. If neither is available, the dialog directs the person to 帳號安全. A successful verification retries the original action once. Cancelling leaves the change unapplied.

## API contract

From the repository root, run `bun run openapi` to regenerate `src/api/schema.gen.ts` and `src/api/schemas.zod.gen.ts` in the dashboard. Response parsers validate the JSON against the generated schemas. The dashboard does not import backend code.

Server-side sessions, roles, CSRF/origin checks and resource authorization are the API's job. Role checks in the frontend only decide what navigation shows.

## Data and motion

- **Queries.** Lists use TanStack Query with a 30-second freshness window. Revisits reuse cached data and refresh in the background, and a failed refresh keeps the last result with a notice.
- **Code loading.** Pages are lazy imports in `src/app/route-components.ts`. Navigation prepares their chunks and first reads on pointer or keyboard intent.
- **Release changes.** A failed lazy import reloads once per new build.
- **Motion.** `src/components/view-transition.tsx` gives directional transitions: forward from the right, back from the left, siblings rise. Under reduced motion they become plain fades.

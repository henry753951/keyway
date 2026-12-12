# Where a change belongs

Before editing, record who needs the change and why it belongs in this repository.

- Submit reusable features, security fixes, identity and group behavior, UI components,
  tests and documentation to the upstream project first. A problem discovered at
  one site can still be a general bug. Use a minimal example with synthetic data.
- Keep site-specific integrations, hardware views and local workflows in the site's
  fork. Split mixed requests into a reusable upstream change and a downstream change.
- Keep live infrastructure configuration, internal addresses and account bindings
  in private deployment management. Use secret references. Never include credentials,
  real member lists, telemetry samples or sensitive logs in a public branch or PR.

Use a topic branch and a pull request. Run focused checks locally with the versions
in mise.toml and the existing Bun lockfile. Add regression coverage for fixes.
Wait for PR CI (`mise run ci`) to pass before merging. Do not push code directly to main.

## Updating a fork

Use origin for the fork and upstream for the original project. Verify both remotes.
Before each site change, fetch upstream and origin. Merge upstream/main into a sync
branch based on origin/main. Preserve site changes when resolving conflicts and run
both the shared checks and site smoke tests. Record the upstream SHA and any conflict
decisions. Merge the sync PR **without squashing** so the upstream commit remains
an ancestor. If already current, record the ancestor check and skip the empty PR.
Start the site branch from the refreshed fork. Repeat the check before merging.
Do not force-push, reset the fork to upstream, or send site changes back upstream.

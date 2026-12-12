# Managed groups

The read-only planner takes one JSON document on stdin and returns group changes
on stdout for an operator-controlled adapter. Never log the account data. Run
`node apps/api/src/scripts/group-plan.ts` with a read-only DATABASE_URL.

```json
{
  "policy": {
    "realm": "example",
    "rules": [{"role": "member", "group": "shared"}],
    "accounts": [{"userId": "e363eb2b-8401-4701-a68d-7f1cd3694862", "username": "oldname"}]
  },
  "target": [{"userid": "oldname@example", "groups": ["project-local"]}],
  "available": ["shared", "project-local"]
}
```

Only explicitly paired users and managed groups participate. Pending users keep
their current memberships. Disabled users lose only managed memberships. A missing
role, source identity, or active target aborts the whole plan. The output includes
before and after snapshots. Recheck the before set under the destination's lock.
Apply only the listed additions and removals. Neither user ACLs nor local groups
are managed. Do not enable a second writer such as an OpenID provider's automatic
group replacement alongside this integration.

## Team roles

Open 管理主控台 → 角色 with a recently verified administrator session to create,
rename or manage a team. Copy its stable key from 識別碼. Renaming preserves
bindings. Use the key in an application's access rules, OIDC groupRules or the
managed group planner. An application's directory entry and sign-in access have
independent audiences. Team membership does not grant platform administration.

Account edits change only the two system roles. A membership change invalidates
the affected user's sessions, creates an audit event and notifies the user.
Previously issued signed tokens and downstream sessions have their own lifetime.
Remove references in applications, directories, links and announcements before
deleting a team. Review external mappings separately before deletion. A missing
role stops the managed planner, so remove obsolete policy entries deliberately.

## Administrator verification

Team changes, administrator creation, account status and system role edits,
and MFA resets require a browser session verified by Passkey or TOTP within
five minutes. Existing sessions start without this proof after migration.
An email, OAuth or recovery-code recheck cannot renew an earlier strong proof.
Before rollout, verify that administrators have working factors and that a
second active administrator outside recovery is available. The service refuses
to disable, demote or reset the final usable administrator.

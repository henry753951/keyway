# Importing pending accounts

Run the host operator tool with a private JSON manifest on stdin. Use a stable
directory identifier and immutable source IDs. Never commit a real manifest.
The same directory and external ID always derive the same Keyway UUID.

```json
{"source":"example-directory","accounts":[
  {"externalId":"123","username":"example","email":"person@example.test",
   "displayName":"Example","roles":["member"]}
]}
```

Use `node apps/api/src/scripts/import-accounts.ts --validate` first. It needs
no database. Set DATABASE_URL for `--preview` to check existing bindings, then
use `--apply` with the same input to create pending accounts in one transaction.
A duplicate username, conflicting email, or changed role stops the batch. Repeating
an identical import does not change existing accounts. Only the member and admin
roles are supported. Import does not set verified email, copy authentication factors,
send mail, issue links, or provision NAS accounts. Use the invitation flow after
the directory and application access rules have been reviewed.

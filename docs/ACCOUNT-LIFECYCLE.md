# Account lifecycle

A member changing their email proves a recent Passkey or authenticator sign-in
and enters a code mailed to the new address. The code belongs to that user and
session. An administrator's direct edit invalidates pending changes and previously
issued invitations. It does not send a confirmation to the replacement address.

Before deletion, review the member's sessions, roles, apps, tokens and linked
accounts in the member overview. Transfer owned apps first. An administrator
cannot delete their own account or the last active administrator. Deletion ends
Keyway access, removes credentials and keeps audit history. Check external services
separately. They may still have their own sessions, grants, tokens or files.

Choose one project setting for accounts with a managed NAS binding.

- `NAS_USER_DELETION=notice` (default) keeps the external account unchanged.
- `NAS_USER_DELETION=disable` requires the NAS connector, synchronization and a
  verified matching UID. Keyway requests suspension and checks the result before
  deleting its local account. If verification fails, the local account remains.
  Check the remote state and sync status before retrying. Suspension may already
  have taken effect. No automatic rollback re-enables remote access.

Neither option deletes external accounts, home directories or files. An SSO-only
deployment without a managed binding cannot suspend a remote account. Review
these accounts independently. Administrators see retained NAS and linked identity
references in the members list. Marking a row reviewed only acknowledges it.
It does not remove remote data or revoke additional privileges.

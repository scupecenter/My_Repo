# N-045G follow-up: the unopenable-modules note refreshes after a one-click grant

Status: built in this PR (PR #2584). Web only. No migration, no contract change.

## Why
After a one-click Grant View, the unopenable-modules note kept showing the module for up to a minute, until its next scheduled read.

## What this PR changes
- `apps/web/src/api/admin.ts`: the profile replace mutation, on settle, also refreshes the `unopenable-modules` query (together with `profiles` and `assignments`).
- `components/requestAccess.test.tsx`: the one-click test now checks the note is empty after the save.

## Not changed
The request sent (the same profile PUT), permissions, the endpoint, any screen layout.

## Rollout
Applies to the one-click View grant from the note and from the access-requests panel. A changelog fragment (English and Arabic) is in the PR.

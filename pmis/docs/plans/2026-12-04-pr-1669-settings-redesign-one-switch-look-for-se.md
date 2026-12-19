# Plan note for PR #1669: Settings redesign: one switch look for setting checkboxes (rebuild of #1368)

Extracted from the diff against `sr/server-prefs`. It adds no scope. Spec note: `specs/pr-1669-settings-redesign-one-switch-look-for-se.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`sr/server-prefs`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.

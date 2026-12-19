# Plan note for PR #1243: DS-4 stage 3: menus batch (TableKit header, Studio column actions, Studio add menu)

Extracted from the diff against `feat/ds4-stage3-menu`. It adds no scope. Spec note: `specs/pr-1243-ds-4-stage-3-menus-batch-tablekit-header.md`.

## Steps
1. Review the changed code listed in the spec note (140 runtime file(s), 13 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/ds4-stage3-menu`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.

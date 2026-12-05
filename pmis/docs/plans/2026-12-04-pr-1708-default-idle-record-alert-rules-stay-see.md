# Plan note for PR #1708: Default idle-record alert rules stay seeded switched OFF (m169, no behavior change, stacked on #625)

Extracted from the diff against `auto/feat/data-completeness`. It adds no scope. Spec note: `specs/pr-1708-default-idle-record-alert-rules-stay-see.md`.

## Steps
1. Review the changed code listed in the spec note (0 runtime file(s), 0 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`auto/feat/data-completeness`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.

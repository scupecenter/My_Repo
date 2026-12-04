# Plan note for PR #1672: Settings redesign: switch rows on the remaining tabs (rebuild of #1392)

Extracted from the diff against `sr/alerts-tab`. It adds no scope. Spec note: `specs/pr-1672-settings-redesign-switch-rows-on-the-rem.md`.

## Steps
1. Review the changed code listed in the spec note (15 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`sr/alerts-tab`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.

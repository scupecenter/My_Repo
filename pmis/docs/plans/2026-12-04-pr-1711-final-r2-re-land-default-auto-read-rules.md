# Plan note for PR #1711: FINAL-R2 re-land: default auto-read rules (of #1245, migration 1760)

Extracted from the diff against `feat/l1-link-derive-reland`. It adds no scope. Spec note: `specs/pr-1711-final-r2-re-land-default-auto-read-rules.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/l1-link-derive-reland`).

## Rollback
Revert the PR. The migration 1760_auto_read_rule_seeds.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

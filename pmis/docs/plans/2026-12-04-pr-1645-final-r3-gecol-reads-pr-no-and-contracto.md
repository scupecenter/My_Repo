# Plan note for PR #1645: FINAL-R3: GECOL reads pr_no and contractor from the linked order (1090) - supersedes #1207

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1645-final-r3-gecol-reads-pr-no-and-contracto.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1090_gecol_read_from_order.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

# Plan note for PR #1495: C-04 (2/3): neutral wording in design, infra, tools and tests comments

Extracted from the diff against `feat/c04-neutral-1`. It adds no scope. Spec note: `specs/pr-1495-c-04-2-3-neutral-wording-in-design-infra.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 10 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/c04-neutral-1`).

## Rollback
Revert the PR. The migration 1020_finance_aging_bands.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

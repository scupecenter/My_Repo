# Plan note for PR #1917: M5: the Mail section (migration 2200)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

## Done (verified 2026-12-09)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1917-m5-the-mail-section-migration-2200.md`.

## Steps
1. Review the changed code listed in the spec note (22 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 2200_mail_section.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

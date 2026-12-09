# Plan note for PR #1649: R7 add-on: outbound kinds for safety certificates, alert rules, issues (draft)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1649-r7-add-on-outbound-kinds-for-safety-cert.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1575_outbound_more_kinds.sql, 1601_outbound_more_kinds_2.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

## Done (verified 2026-12-09)

#1649 merged; mirrors db/sql/1575_outbound_more_kinds.sql and 1601_outbound_more_kinds_2.sql on main

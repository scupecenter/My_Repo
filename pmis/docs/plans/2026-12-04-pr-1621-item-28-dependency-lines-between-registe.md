# Plan note for PR #1621: Item 28: dependency lines between register records (Gantt overlay), migration 1528

Extracted from the diff against `item28`. It adds no scope. Spec note: `specs/pr-1621-item-28-dependency-lines-between-registe.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`item28`).

## Rollback
Revert the PR. The migration 1528_site_gantt_record_lines.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

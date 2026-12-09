# Plan note for PR #1805: R3-6: server-side drafts in dialogs and Settings pages (Q115)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1805-r3-6-server-side-drafts-in-dialogs-and-s.md`.

## Steps
1. Review the changed code listed in the spec note (19 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1244_unsaved_guard_pages.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

## Done (verified 2026-12-09)

- Migration 1244 and mirror: db/sql/1244_unsaved_guard_pages.sql, migration 1244
- Server-side drafts in dialogs and Settings pages: 1244 sql (not line-checked)
- EN and AR keys paired, docs same PR: on main with the migration

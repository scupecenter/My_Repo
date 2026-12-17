# Plan note for PR #1337: docs(db): regenerate four diverged SQL mirrors from their migrations

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1337-docs-db-regenerate-four-diverged-sql-mir.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 0 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 183_lessons_learned_register.sql, 255_web_push.sql, 560_dashboard_share_links.sql, 658_scheduled_export_mail.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

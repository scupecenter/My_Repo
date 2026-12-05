# docs(db): regenerate four diverged SQL mirrors from their migrations

Spec note for PR #1337, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: docs(db): regenerate four diverged SQL mirrors from their migrations
- Base branch: `main`
- Size: 5 files changed, 67 insertions(+), 50 deletions(-)
- Class: Behavior-changing: touches db
- Migration: 183_lessons_learned_register.sql, 255_web_push.sql, 560_dashboard_share_links.sql, 658_scheduled_export_mail.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `db/sql/183_lessons_learned_register.sql`
- `db/sql/255_web_push.sql`
- `db/sql/560_dashboard_share_links.sql`
- `db/sql/658_scheduled_export_mail.sql`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-11-30-mirrors-regenerated.md`

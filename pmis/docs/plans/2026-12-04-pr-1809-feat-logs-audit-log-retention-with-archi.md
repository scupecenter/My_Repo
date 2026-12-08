# Plan note for PR #1809: feat(logs): audit log retention with archive-before-purge, never purged by default, settable 365-3650 days (migration 1844)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1809-feat-logs-audit-log-retention-with-archi.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1844_audit_log_retention.sql, 1845_audit_archive_export.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

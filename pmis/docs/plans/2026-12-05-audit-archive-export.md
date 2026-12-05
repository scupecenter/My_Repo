# Audit Log archive and CSV export (re-land of #1810)

Why: #1810 was merged into a stack base branch and never reached main. This PR puts its content on main in one piece.

What it carries (recovered unchanged except the migration numbers 5085 to 5085 and 5086 to 5086):
- Migration 5085: setting `logs.retention.audit_log_days` (default and floor 365), table `audit_log_archive` (append-only, RLS, no app grants), `log_purge_audit_log()` archives the expired prefix before deleting it, `audit_archive_read()`.
- Migration 5086: `audit_archive_count()`, the exact-count door of the export row cap.
- API: archive read and CSV export endpoints (System Admin only, background job, requester-only download, audited), retention setting in Settings.
- Web: Audit Log archive button, Retention screen field, mocks, i18n (en, ar), tests.
- Docs: spec `docs/spec/audit-log-retention.md`, two changelog fragments, HANDOVER line.

Numbers: 5085 and 5086 are free on main and on every open PR head (checked 2026-12-05).

Checks: full migration replay, `apps/api/test/audit-log-retention.test.ts` on a PG16 database, web `logs.test.tsx` and `lib.test.ts` where runnable.

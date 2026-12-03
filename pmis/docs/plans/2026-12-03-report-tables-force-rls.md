# Plan: Report Center door tables, FORCE row security

- Migration 4843 (`db/sql/4843_report_tables_force_rls.sql`, byte-identical prisma mirror): FORCE on three tables, idempotent, guarded by `to_regclass`.
- Test `apps/api/test/report-tables-rls.test.ts`: flags set, application role has no table right. The existing report-send and report-schedules tests prove the doors still work.
- Stacked on #1684 (Report Center base, carries send, delivery log, snapshots, schedules). Rollback: `ALTER TABLE ... NO FORCE ROW LEVEL SECURITY`.

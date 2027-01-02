# Plan note for PR #1840: R2-12 re-land: Report Center stack + expiring public report link (of #852+#1112, migrations 1876/1847-1849/1870-1872)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1840-r2-12-re-land-report-center-stack-expiri.md`.

## Steps
1. Review the changed code listed in the spec note (55 runtime file(s), 22 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021553_report_deliveries.sql, 202701021554_report_schedules.sql, 202701021555_report_settings.sql, 202701021556_report_alerts.sql, 202701021557_report_designs.sql, 202701021558_report_company_contacts.sql, 202701021559_report_public_share.sql, 202701021600_report_tables_least_privilege.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

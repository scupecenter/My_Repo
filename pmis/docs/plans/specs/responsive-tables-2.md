# Responsive tables, part 3: remaining unwrapped tables

A repo scan (tables with no scroll box and no ResponsiveTable) found 7 files outside the earlier parts. Six use `ResponsiveTable` now: CompanyScoreRanking, Workload (3 tables), CompanyPage, BatchEditBar, WorkflowLocks, StageTimes. The Audit Log page (pages/logs/AuditLog.tsx) is a log screen and stays untouched. After this part no table in the app without a scroll box remains except StandardTable, TableStandard, TableKit (off-limits) and the Audit Log.

Layout only. Rendering and tests as in the ResponsiveTable spec.

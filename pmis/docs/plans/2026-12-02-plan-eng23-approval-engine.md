# Plan: ENG-23 shared approval engine
1. Audit of every approval area (docs/specs/eng23-approval-engine-audit.md).
2. Migration 3000: setting, two tables, area list, trigger on each area table, state and save functions, record reader, data reset coverage.
3. API: approvals-engine service and controller. Contract 0.15.3000.
4. Web: Settings > Workflow > Approval levels card (switch, stages, record). EN and AR.
5. Tests: approval-engine.test.ts (default OFF, trigger on every area table, closed tables, writer validation), ApprovalEngine.test.tsx.
Checked in CI: API tests on PostgreSQL 16, RLS coverage, mirrors, contract lint, web tests.

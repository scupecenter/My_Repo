# Docs and comments: neutral approval wording

Spec note for PR #1908, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Docs and comments: neutral approval wording
- Base branch: `main`
- Size: 148 files changed, 375 insertions(+), 355 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- `CHANGELOG.md`
- `CLAUDE.md`
- `HANDOVER.md`
- `README.md`
- `THIRD_PARTY_NOTICES.md`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/dashboard/dashboard-extras.rules.ts`
- `apps/api/src/dashboard/dashboard-shares.controller.ts`
- `apps/api/src/dashboard/dashboard-shares.service.ts`
- `apps/api/src/data-hub/data-hub.service.ts`
- `apps/api/src/finance-hub/finance-hub.service.ts`
- `apps/api/src/issues/issue-stopped.service.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/master-import/register-sheets.ts`
- `apps/api/src/matrix/matrix.service.ts`
- `apps/api/src/me/profile.service.ts`
- `apps/api/src/media/media.service.ts`
- `apps/api/src/media/thumbs.ts`
- `apps/api/src/ops/training-mode.service.ts`
- `apps/api/src/roles/roles.service.ts`
- `apps/api/src/settings/data-reset.service.ts`
- `apps/api/src/settings/ui-identity.service.ts`
- `apps/api/src/site-master/site-master-sections.ts`
- `apps/api/src/site-master/site-master.service.ts`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/api/src/templates/import.service.ts`
- `apps/api/src/users/users.service.ts`
- `apps/api/src/workflow/task-view.service.ts`
- `apps/api/src/workflow/workflow-editor.controller.ts`
- `apps/api/src/workflow/workflow-editor.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AdminApproveDialog.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/EvidenceDot.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SitesWideTable.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/lib/brands.ts`
- `apps/web/src/lib/dailyPlan.ts`
- `apps/web/src/lib/icons.ts`
- `apps/web/src/lib/matrixLevels.ts`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/sitePhases.ts`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/handlers.sites.ts`
- `apps/web/src/mocks/handlers.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/Reconciliation.tsx`
- `apps/web/src/pages/dashboardTabs.ts`
- `apps/web/src/pages/library/Media.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
- `apps/web/src/pages/settings/TrainingMode.tsx`
- and 9 more
Tests:
- `apps/api/test/admin-approve-uploads.test.ts`
- `apps/api/test/admin-direct-edit.test.ts`
- `apps/api/test/assignments-fleet.test.ts`
- `apps/api/test/b11-split.test.ts`
- `apps/api/test/calc-owner-answers.test.ts`
- `apps/api/test/contracts-parties.test.ts`
- `apps/api/test/dashboard.test.ts`
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/gate-moved-past.test.ts`
- `apps/api/test/gates-scope-match.test.ts`
- `apps/api/test/historical-gates-dates.test.ts`
- `apps/api/test/historical-manual-ms.test.ts`
- `apps/api/test/historical-no-source.test.ts`
- `apps/api/test/historical-reapply.test.ts`
- `apps/api/test/historical-register-tasks.test.ts`
- `apps/api/test/historical-registers.test.ts`
- `apps/api/test/hlc-procurement.test.ts`
- `apps/api/test/levels-permits.test.ts`
- `apps/api/test/master-import-na.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/media-gallery.test.ts`
- `apps/api/test/milestone-autodate.test.ts`
- `apps/api/test/moved-past-site-rfi.test.ts`
- `apps/api/test/name-ar-corrections.test.ts`
- `apps/api/test/site-workflow-locks.test.ts`
- `apps/api/test/templates-import.test.ts`
- `apps/api/test/training-mode.test.ts`
- `apps/api/test/two-factor.test.ts`
- `apps/api/test/ui-identity.test.ts`
- `apps/api/test/upload-policy.test.ts`
- `apps/api/test/views.test.ts`
- `apps/api/test/workflow-editor.test.ts`
- `apps/api/test/x-features.test.ts`
- `apps/web/e2e/registers.spec.ts`
- `apps/web/e2e/streams.spec.ts`
- `apps/web/src/pages/historicalDirectApproval.test.tsx`
- `apps/web/src/pages/historicalReapply.test.tsx`
- `apps/web/src/pages/historicalRegisters.test.tsx`
- `apps/web/src/pages/identity.test.tsx`
- `apps/web/src/pages/library/Media.test.tsx`
- `apps/web/src/pages/savedViewsLists.test.tsx`
- `apps/web/src/pages/twoFactor.test.tsx`
- `tests/db-security/README.md`
- `tests/db-security/cases/91_hlc_procurement.sql`
- `tests/db-security/cases/92_gates_scope_match.sql`
- `tests/db-security/cases/99_levels_permits.sql`
- `tests/db-security/cases/C14_historical_registers.sql`
- `tests/db-security/cases/D10_historical_gates_dates.sql`
- `tests/db-security/cases/D11_historical_manual_ms.sql`
- `tests/db-security/cases/D5_historical_reapply.sql`
- `tests/db-security/cases/D9_historical_no_source_na.sql`
- `tests/db-security/cases/E1_ui_brand.sql`
- `tests/db-security/cases/E3_gate_moved_past_no_microwave.sql`
- `tests/db-security/cases/E5_master_import_na.sql`
- `tests/db-security/cases/E6_moved_past_site_rfi.sql`
- `tests/db-security/cases/F4_site360_column_admin.sql`
Docs:
- `docs/README.md`
- `docs/adr/0002-authentication.md`
- `docs/adr/0010-versioned-workflow-definition.md`
- `docs/adr/0015-gate-date-conditions.md`
- `docs/adr/0016-report-center.md`
- `docs/adr/0017-companies-page.md`
- `docs/changelog-fragments/2026-12-02-neutral-approval-wording.md`
- `docs/customer/01-system-overview.md`
- `docs/ops/data-reset.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-kpis.md`
- `docs/spec/open-questions.md`
- `docs/spec/owner-answers-2026-10-29.md`
- `docs/spec/owner-answers-2026-11-04.md`
- `docs/spec/registers-and-streams.md`
- `docs/spec/rules.md`
- `docs/specs/b4-outstanding-advances-tile.md`

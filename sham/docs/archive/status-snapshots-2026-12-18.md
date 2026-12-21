# Archived status snapshots — re-checked 2026-12-18

Every dated snapshot line that stood at the head of a plan, spec or ADR under `sham/docs/` was moved here verbatim on 2026-12-18 (SKILLS-FIX-20261218-36), so a first reader no longer meets a stale dated claim as if it were current. Nothing was deleted: each line below is the exact line that stood in its file, with the file it came from.

Re-check method, stated plainly: on 2026-12-18 each line was re-checked against main `639ee86755fe4950fcb3bb9670bb586b22e81565` for the artifacts it names — every backticked path was looked up in the main tree, every backticked identifier was looked up in the named files, and every backticked route was looked up in `sham/apps/web/src/App.tsx`. The result per file is recorded under its line. This is a named-artifact re-check, not a re-assertion of the prose: ratios, point counts and partial claims inside a line remain historical and are not re-asserted as current. Current truth is the code and `sham/HANDOVER.md`.

Files archived: 227 of the 238 files that contained the words "checked against main" on main that day. Of the other 11, 9 carry a live instruction to check migration and contract label numbers against main before a build and were left untouched, `sham/docs/README.md` explained the snapshot convention and now points here, and `sham/docs/adr/0016-report-center.md` had already had its layered status consolidated into one current status in this carrier, so no snapshot line remained there to archive. 75 of the archived lines had first been re-verified against main and date-raised to 2026-12-18 in commit c548b282 (3 of them corrected to verified facts: display-extras, idempotency-store, site-master-filters-wide); the line archived below for each of those is that corrected 2026-12-18 line, verbatim.

## `sham/docs/adr/0004-workflow-engine.md`

> - Update 2026-12-04 (checked against main): the engine is built: `task_instances`, `workflow_steps` and `matrix_cells` exist in the database and API code. The status above is the 2026-10 state; open items B5 to B7 were not re-checked.

Named-artifact re-check 2026-12-18: 0 of 3 named artifacts found by that check. Not found: identifier-in-named-file `task_instances`; identifier-in-named-file `workflow_steps`; identifier-in-named-file `matrix_cells`.

## `sham/docs/adr/0005-template-versioning-and-import.md`

> - Update 2026-12-04 (checked against main): built: `template_versions`, `import_batches` and the hidden `_tpl` sheet check exist in code. Item 6 (legacy Master path) was not re-checked.

Named-artifact re-check 2026-12-18: 0 of 3 named artifacts found by that check. Not found: identifier-in-named-file `template_versions`; identifier-in-named-file `import_batches`; identifier-in-named-file `_tpl`.

## `sham/docs/adr/0007-configuration-versioning.md`

> - Update 2026-12-04 (checked against main): built in part: versioned configuration tables exist in code (for example `workflow_versions`). Item 4 (Document Library versions) was not re-checked.

Named-artifact re-check 2026-12-18: 0 of 1 named artifacts found by that check. Not found: identifier-in-named-file `workflow_versions`.

## `sham/docs/adr/0010-versioned-workflow-definition.md`

> - Update 2026-12-04 (checked against main): built: `workflow_versions` exists in the database and the `/workflow/versions/{v}` route exists in the API. Items 5 and 7 were not re-checked.

Named-artifact re-check 2026-12-18: 0 of 2 named artifacts found by that check. Not found: route-in-App.tsx `/workflow/versions/{v}`; identifier-in-named-file `workflow_versions`.

## `sham/docs/adr/0011-contract-v0.2.md`

> - Update 2026-12-04 (checked against main): superseded as a version label: the contract has moved far past 0.2 (`contracts/openapi.yaml` is at 0.15.x). Keep this record for the decisions it made; the file `contracts/openapi.yaml` is the current contract.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/adr/0017-companies-page.md`

> - Update 2026-12-04 (checked against main): the Companies page is built: `/companies` and `/companies/:id` (`CompanyPage`) exist in the web app. "The build is in progress" above is out of date.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/plans/2026-11-04-owner-answers-gap.md`

> Status (checked against main 2026-12-04): appears built, 114 of 120 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-07-assignments-fleet-advances.md`

> Status (checked against main 2026-12-09): 54 of 54 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-12-admin-features-agent-brief.md`

> Status (checked against main 2026-12-04): historical record (brief, review or proposal for a point in time). It makes no build claim to check; the code is the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-12-admin-features.md`

> Status (checked against main 2026-12-04): partly verified: `is_milestone_task` and `date_field` exist in code (`apps/web/src/api/schema.d.ts`). Historical plan; read the code for current behavior.

Named-artifact re-check 2026-12-18: 2 of 3 named artifacts found by that check. Not found: identifier-in-named-file `is_milestone_task`.

## `sham/docs/plans/2026-11-14-dashboard-review.md`

> Status (checked against main 2026-12-04): historical record (brief, review or proposal for a point in time). It makes no build claim to check; the code is the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-14-documents-grids-proposal.md`

> Status (checked against main 2026-12-18): the `/document-library` route named here exists in the code. Proposal text; read the code for what was built.

Named-artifact re-check 2026-12-18: 0 of 1 named artifacts found by that check. Not found: route-in-App.tsx `/document-library`.

## `sham/docs/plans/2026-11-14-features-build-plan.md`

> Status (checked against main 2026-12-04): historical record (brief, review or proposal for a point in time). It makes no build claim to check; the code is the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-14-features-review.md`

> Status (checked against main 2026-12-04): historical record (brief, review or proposal for a point in time). It makes no build claim to check; the code is the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-15-site-master-sla-weight-plan.md`

> Status (checked against main 2026-12-04): mostly not in the code, 0 of 1 identifiers and paths it names exist in the code. Treat as superseded or not built until checked.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-22-workflow-studio.md`

> Status (checked against main 2026-12-04): built, code found: `/workflow/versions/{v}` and `/workflow/site-migrations` routes, `apps/web/src/pages/settings/studio/`.

Named-artifact re-check 2026-12-18: 1 of 3 named artifacts found by that check. Not found: route-in-App.tsx `/workflow/versions/{v}`; route-in-App.tsx `/workflow/site-migrations`.

## `sham/docs/plans/2026-11-23-next-ui-cleanup.md`

> Status (checked against main 2026-12-04): appears built, 41 of 41 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-23-site-master-filters-wide.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/views/site-master-columns-sql.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/2026-11-27-appearance-profiles.md`

> Status (checked against main 2026-12-04): appears built, 14 of 14 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-column-isolation.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-daily-plan-template.md`

> Status (checked against main 2026-12-04): appears built, 6 of 6 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-floating-inbox.md`

> Status (checked against main 2026-12-18): built, code found: `inbox_anchor` and `inbox_panel` settings in `apps/api/src/settings/ui-prefs.ts`.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/plans/2026-11-27-layout-panel.md`

> Status (checked against main 2026-12-04): appears built, 9 of 12 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-settings-review-gaps.md`

> Status (checked against main 2026-12-04): built, code found: `weight_set_errors`, `apps/web/src/pages/settings/AccessReview.tsx`, `settingsChangePreview.test.tsx`.

Named-artifact re-check 2026-12-18: 2 of 3 named artifacts found by that check. Not found: identifier-in-named-file `weight_set_errors`.

## `sham/docs/plans/2026-11-27-sidebar-prefs.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-spec-a1-site-location-from-acquisition.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-spec-a10-shortage-draft-procurement.md`

> Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-spec-a8-handover-open-items-warning.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-spec-item10-more-menu.md`

> Status (checked against main 2026-12-04): partly found: a more-menu preference exists in `apps/api/src/settings/ui-prefs.ts`; no dedicated icon-grid component was found by name. Not confirmed built.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/2026-11-27-spec-notification-policy.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/529_notification_policy_applied.sql`, `apps/api/test/notification-policy-applied.test.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-27-unsaved-guard.md`

> Status (checked against main 2026-12-04): partly built or renamed since, 2 of 3 identifiers and paths it names exist in the code. Check the code before relying on the rest.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-27-workspace-logo.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-capacity-planning.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-companies-report-center-automation.md`

> Status (checked against main 2026-12-09): 26 of 51 points executed, 25 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-conditional-formatting.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-daily-digest.md`

> Status (checked against main 2026-12-04): appears built, 8 of 8 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-default-view.md`

> Status (checked against main 2026-12-04): appears built, 7 of 7 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-display-extras.md`

> Status (checked against main 2026-12-18): `copy_link`, `chart_png` and `totals_row` are in `apps/web/src/lib/uiExtras.ts`, and `apps/web/src/lib/chartPng.ts` and `apps/web/src/lib/columnTotals.ts` exist on main; `last_updated` and `relative_due` are not in `uiExtras.ts`. Original status: in build, one draft PR per feature, stacked in the order below. Owner approval: relayed by main on 2026-11-27 and 2026-11-28 (the owner's voice).

Named-artifact re-check 2026-12-18: 7 of 9 named artifacts found by that check. Not found: identifier-in-named-file `last_updated`; identifier-in-named-file `relative_due`.

## `sham/docs/plans/2026-11-28-item9-group-summary.md`

> Status (checked against main 2026-12-04): appears built, 7 of 7 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-layoutpanel-everywhere.md`

> Status (checked against main 2026-12-04): built per its own title; `StandardTable` exists in code. Not re-verified screen by screen.

Named-artifact re-check 2026-12-18: 0 of 1 named artifacts found by that check. Not found: identifier-in-named-file `StandardTable`.

## `sham/docs/plans/2026-11-28-login-card.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/657_login_card_display.sql`, `apps/web/e2e/login-card.spec.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-28-more-menu-grid.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-notification-personal.md`

> Status (checked against main 2026-12-04): appears built, 14 of 14 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-pivot-view.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/lib/pivot.ts` and `pivot.test.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-28-site-sheet.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/SiteSheet.tsx`, `apps/web/src/pages/siteSheet.test.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-28-spec-a1b-site-address-change.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-spec-automation-centre.md`

> Status (checked against main 2026-12-04): appears built, 4 of 4 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-spec-compare-sites.md`

> Status (checked against main 2026-12-04): built, code found: routes `/sites` and `/reports/site-compare` in the code.

Named-artifact re-check 2026-12-18: 0 of 2 named artifacts found by that check. Not found: route-in-App.tsx `/sites`; route-in-App.tsx `/reports/site-compare`.

## `sham/docs/plans/2026-11-28-spec-gantt-critical-path.md`

> Status (checked against main 2026-12-18): built, code found: `criticalPath` in `apps/web/src/lib/gantt.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-28-spec-gantt-deps-today.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/lib/gantt.ts`, `apps/web/src/components/SiteGantt.test.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-28-spec-gantt-what-if.md`

> Status (checked against main 2026-12-04): built, code found: `apps/web/src/lib/gantt.ts`, `SiteGantt.test.tsx`; the what-if part itself was not isolated.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-28-spec-link-conflict.md`

> Status (checked against main 2026-12-04): appears built, 6 of 6 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-spec-phase4-built.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-spec-plan-baselines.md`

> Status (checked against main 2026-12-04): appears built, 7 of 7 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-spec-rule-dry-run.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1478_rule_dry_run.sql` and the `/settings/alert-rules/{id}/dry-run` route.

Named-artifact re-check 2026-12-18: 1 of 2 named artifacts found by that check. Not found: route-in-App.tsx `/settings/alert-rules/{id}/dry-run`.

## `sham/docs/plans/2026-11-28-spec-stage-times.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/insights/stage-times.service.ts`, migration 0623.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/2026-11-28-start-checklist.md`

> Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-28-toast.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/Toast.tsx`, `toast.test.tsx`, `apps/web/e2e/toast.spec.ts`.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/plans/2026-11-29-comment-threads.md`

> Status (checked against main 2026-12-04): appears built, 8 of 8 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-29-config-diff.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-29-field-first.md`

> Status (checked against main 2026-12-04): appears built, 8 of 8 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-29-finance-aging-bands.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-29-login-screen.md`

> Status (checked against main 2026-12-09): 9 of 9 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-29-on-air-board.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/dashboard/on-air-board.controller.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/2026-11-29-range-edit.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-29-system-health.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-29-table-aids.md`

> - Raw `<table>` screens move to `StandardTable` in the stacked FR-12 PRs (#883 batch 1 up to #1386 batch 17 and #1520 batches 18 to 37, whose coverage manifest lists each file). Checked against main at this head: 121 files contain `<table`; #1520 leaves 33 of them raw (4 are lib, mock or HTML-string files, not screens).

Named-artifact re-check 2026-12-18: 0 of 3 named artifacts found by that check. Not found: identifier-in-named-file `<table>`; identifier-in-named-file `StandardTable`; identifier-in-named-file `<table`.

## `sham/docs/plans/2026-11-29-training-mode.md`

> Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-30-dash_compare_all.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-30-dash_default_filter.md`

> Status (checked against main 2026-12-04): built, code found: migration 1073, `DefaultFilterBar`, `apps/web/e2e/dash-default-filter.spec.ts`.

Named-artifact re-check 2026-12-18: 1 of 2 named artifacts found by that check. Not found: identifier-in-named-file `DefaultFilterBar`.

## `sham/docs/plans/2026-11-30-dash_empty_state.md`

> Status (checked against main 2026-12-18): built, code found: migration 1072, `apps/web/src/api/dashEmptyState.ts`, `apps/web/e2e/dash-empty-state.spec.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/2026-11-30-dash_keyboard.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-30-dash_number_format.md`

> Status (checked against main 2026-12-04): appears built, 4 of 4 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-30-dash_print.md`

> Status (checked against main 2026-12-04): appears built, 6 of 6 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-30-dash_screen.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-11-30-ux3-design-quality.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-12-01-tvmode-sidebar-test-timeout.md`

> Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-12-02-s3-schedules.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/2026-12-02-s5-file-limits.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/file-limits/`, migration 2771.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/2026-12-04-field-trips-test-dates.md`

> Status (checked against main 2026-12-04): built, code found: `apps/api/test/field-trips.test.ts` (test-only change).

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/P9-warehouse.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/hardening-history-claim.md`

> Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/hardening-warehouse-locks.md`

> Status (checked against main 2026-12-09): 9 of 9 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/security-passkeys-design.md`

> Status: built since this design was written (checked against main 2026-12-04): `db/sql/293_passkeys.sql` and the passkey second-step routes in `apps/api/src/auth/auth.controller.ts`. This file keeps the design record. Original status: design only. No code in this PR yet. Reserved numbers: migration 0294+, contract 0.15.194+ (re-check live before the first code push).

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/spec-link-triggers.md`

> Status (checked against main 2026-12-04): appears built, 10 of 10 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/spec-media-export.md`

> Status (checked against main 2026-12-09): 0 of 4 points executed, 4 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/spec-media-notifications.md`

> Status (checked against main 2026-12-04): partly verified: `followed_change` and `min_files` exist in code. Read the code for the rest.

Named-artifact re-check 2026-12-18: 0 of 2 named artifacts found by that check. Not found: identifier-in-named-file `followed_change`; identifier-in-named-file `min_files`.

## `sham/docs/plans/specs/alert-dlp-result-kinds.md`

> Status (checked against main 2026-12-04): appears built, 6 of 6 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/alert-link-empty.md`

> Status (checked against main 2026-12-04): appears built, 9 of 9 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/assignment-templates.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/assignTemplates.test.tsx`, `AssignTemplates`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/audit-entity-modules.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1085_audit_entity_modules.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/auto-9-link-fills.md`

> Status (checked against main 2026-12-04): appears built, 7 of 7 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/blocking-photo-minimum.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/c4-tools-equipment.md`

> Status: built since this spec was written (checked against main 2026-12-04): `db/sql/596_tools_equipment_register.sql` and its register. Read the code for the current behavior; this file keeps the agreed details.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/contractor-links.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1082_contractor_links.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/d4-ics-feed.md`

> Status: built since this spec was written (checked against main 2026-12-04): `GET/POST /me/calendar-feed` (`apps/api/src/me/me.controller.ts`), `apps/web/src/api/calendarFeed.ts`. This file keeps the agreed details.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/dialog-frame.md`

> Status (checked against main 2026-12-04): a dialog-frame test exists (`apps/web/src/components/dialogFrame.test.tsx`); the component was not found by name. Built status not confirmed.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/duplicate-role.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/duplicateRole.test.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/empty-states.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/States.tsx` (`EmptyState`, `QueryFallback`), `emptyStates.test.tsx`.

Named-artifact re-check 2026-12-18: 4 of 4 named artifacts found by that check.

## `sham/docs/plans/specs/entity-related.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/relations/entity-related.service.ts`, `apps/web/src/components/RelatedRecords.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/extra-6-merge-sites.md`

> Status (checked against main 2026-12-04): appears built, 7 of 7 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/field-trips-test-dates.md`

> Status (checked against main 2026-12-04): built, code found: `apps/api/test/field-trips.test.ts` (test-only change).

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/final-t4-auto-snag.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/final-t4-expiry-and-auto-snag.md`

> Status (checked against main 2026-12-04): appears built, 11 of 11 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/fr6-follows-tags-locks-activity.md`

> Status (checked against main 2026-12-09): 0 of 4 points executed, 4 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/free-text-lists.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1503_free_text_to_lists.sql`, `apps/api/test/free-text-lists.test.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/gap-2-search-coverage.md`

> Status (checked against main 2026-12-18): built, code found: `registerReach` in `apps/api/src/search/search.service.ts`, `apps/web/src/api/search.ts`.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/plans/specs/gap-6-whats-new-and-guide.md`

> Status (checked against main 2026-12-04): built, code found: `apps/web/src/content/whatsNew.ts`, route `/whats-new`, `/guide`.

Named-artifact re-check 2026-12-18: 1 of 3 named artifacts found by that check. Not found: route-in-App.tsx `/whats-new`; route-in-App.tsx `/guide`.

## `sham/docs/plans/specs/gecol-procurement-link.md`

> Status (checked against main 2026-12-04): appears built, 4 of 4 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/hub-definition.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/import-export-pipeline.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/k7-company-score-history.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/l10-extra-links.md`

> Status (checked against main 2026-12-09): 2 of 4 points executed, 2 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/l5-date-approaching.md`

> Status: built since this spec was written (checked against main 2026-12-04): the `date_approaching` alert rule kind in `apps/api/src/settings/alert-rules.service.ts`. This file keeps the agreed details.

Named-artifact re-check 2026-12-18: 1 of 2 named artifacts found by that check. Not found: identifier-in-named-file `date_approaching`.

## `sham/docs/plans/specs/l7-import-link-validation.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/l8-no-grants-notice.md`

> Status: built since this spec was written (checked against main 2026-12-04): `apps/web/src/components/NoGrantsBadge.tsx` and the notice in `apps/api/src/jobs/jobs.service.ts`. This file keeps the agreed details.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/l9-register-rules-screen.md`

> Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/link-column-type.md`

> Status (checked against main 2026-12-04): partly built or renamed since, 1 of 2 identifiers and paths it names exist in the code. Check the code before relying on the rest.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/ls1-owner-company-links.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1087_owner_company_links.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/ls1-table-link-picker.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1088_table_link_picker.sql`, `apps/api/test/table-link-picker.test.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/ls1-table-link-sources-more.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1089_table_link_sources_more.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/n038-signed-copy-upload-hint.md`

> Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/notify-pipeline.md`

> Status (checked against main 2026-12-04): appears built, 20 of 20 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/party-type-map.md`

> Status (checked against main 2026-12-04): appears built, 8 of 8 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/region-generic-names.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/regions-in-lists.md`

> Status (checked against main 2026-12-04): appears built, 7 of 7 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/register-row-grouping.md`

> Status (checked against main 2026-12-04): partly built or renamed since, 12 of 18 identifiers and paths it names exist in the code. Check the code before relying on the rest.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/register-visibility-guard.md`

> Status (checked against main 2026-12-04): a visibility guard exists in `apps/api/src/site-master/site-master.service.ts` and `apps/web/src/visibilityGuard.test.ts`. Whether every register is covered was not checked.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/report-builder.md`

> Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/scope-flags.md`

> Status (checked against main 2026-12-04): appears built, 12 of 12 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/settings-mode.md`

> Status (checked against main 2026-12-18): built, code found: migration 0842, `apps/web/src/pages/settings/TrainingMode.tsx`, `settingsMode.test.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/plans/specs/site-chain-links.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1081_site_chain_links.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/plans/specs/site-master-locked-legend.md`

> Status (checked against main 2026-12-04): not confirmed: no legend component for the Locked column was found by name in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/site-qr.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/status-update-teams-list.md`

> Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/table-kit-shared.md`

> Status (checked against main 2026-12-04): `TableKit` is used in `apps/web/src/components/DocumentsGrid.tsx` and `GridColumnAdmin.tsx`. Not verified screen by screen.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/plans/specs/unified-record-tools.md`

> Status (checked against main 2026-12-04): appears built, 11 of 11 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/warehouse-scan.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/specs/who-is-working.md`

> Status (checked against main 2026-12-04): appears built, 3 of 4 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/ui-review/P10-daily-plan-more.md`

> Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/ui-review/P5-exports.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/ui-review/P6-inbox-show.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/ui-review/P7-signout.md`

> Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/plans/ui-review/P8-column-lock-row.md`

> Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/reference/GSDN_Rebuild_Decisions.md`

> Status (checked against main 2026-12-04): historical decision log from the rebuild from the Excel workbook. It makes no build claim; the code is the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/reference/dashboard-share.md`

> Status (checked against main 2026-12-04): built, migrations 0561 (`dashboard_share_links`) and 1120 (RLS), route `/dashboard/shared/:token` in `apps/web/src/App.tsx`.

Named-artifact re-check 2026-12-18: 1 of 3 named artifacts found by that check. Not found: route-in-App.tsx `/dashboard/shared/:token`; identifier-in-named-file `dashboard_share_links`.

## `sham/docs/spec/a11y-skip-link.md`

> Status (checked against main 2026-12-18): built, code found: the skip link in `apps/web/src/components/Shell.tsx`, test `Shell.skip.test.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/alerts-strip-project-status.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/DashboardAlertsStrip.test.tsx`, `apps/web/src/pages/DashboardAlertsStrip.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/axe-lists-contrast.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/e2e/a11y.spec.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/budget-earned-value.md`

> Status (checked against main 2026-12-18): built, code found: progress, EV, CPI and EAC in `apps/api/src/finance-hub/finance-budget.service.ts`, test `apps/web/src/pages/financeHub.test.tsx`. The progress source changed later (see the line "Superseded later" below).

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/cw-forms-binding.md`

> Status (checked against main 2026-12-04): built in part: `db/sql/711_cw_warehouse_forms.sql` and the `/settings/dlp` route in `apps/api/src/settings/settings-screens.service.ts`. Each binding row was not checked.

Named-artifact re-check 2026-12-18: 2 of 3 named artifacts found by that check. Not found: route-in-App.tsx `/settings/dlp`.

## `sham/docs/spec/cw-warehouse-forms.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/711_cw_warehouse_forms.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/dash-phone-overflow.md`

> Status (checked against main 2026-12-04): partly confirmed: the `dash-f13` hook it names is in `apps/web/src/pages/Dashboard.tsx`. The layout result was not checked.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/dashboard-alerts-strip.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/dashboard/dashboard-alerts-strip.service.ts`, `apps/web/src/pages/DashboardAlertsStrip.test.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/dashboard-card-width-no-access.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/dashboardNoAccess.tsx`, `db/sql/1290_dash_card_widths.sql`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/dashboard-default-widths.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1365_dash_default_widths.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/dashboard-flow-followup.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/dashboard/dashboard-flow.controller.ts`, `apps/api/src/dashboard/dashboard-flow.service.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/dashboard-hub-cards.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/dashboardHubCards.test.tsx`, `apps/web/src/pages/dashboardHubCards.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/dashboard-kpis.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/dashboardKpis.test.tsx`, `apps/web/src/pages/dashboardKpis.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/dashboard-phone-fit.md`

> Status (checked against main 2026-12-04): built, code found: scrolling regions (`overflow-x-auto`) in `apps/web/src/pages/Dashboard.tsx`; the known-findings list in `apps/web/e2e/visual-gate.spec.ts` is empty, as this spec says. The 390 px result itself was not run.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/spec/dashboard-skeleton-loading.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/DashboardSkeleton.test.tsx`, `apps/web/src/pages/DashboardSkeleton.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/dashboard-strip-team-certs.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1239_dash_strip_team_certs.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/download-headers.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/test/download-headers.test.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/executive-weekly-pack.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/861_weekly_pack.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/export-owner-checks.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/documents/documents.controller.ts`, `apps/api/test/document-library.test.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/field-outbox-generalised.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/mail/outbox-mail.ts`, `apps/web/src/lib/fieldOutbox.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/filters-related-folders.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/lib/viewFolders.test.tsx`, `apps/web/src/lib/viewFolders.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/heavy-rate-limits.md`

> Status (checked against main 2026-12-04): built, code found: migration 0913 (`heavy_rate_limits`) and `rate.export_per_minute` in `apps/api/src/exports/master-export.service.ts`.

Named-artifact re-check 2026-12-18: 2 of 3 named artifacts found by that check. Not found: identifier-in-named-file `heavy_rate_limits`.

## `sham/docs/spec/home-phone-fit.md`

> Status (checked against main 2026-12-04): built, code found: `card gx overflow-auto` in `apps/web/src/pages/MyWork.tsx` and `apps/web/src/components/TaskRow.tsx`; the known-findings list in `apps/web/e2e/visual-gate.spec.ts` is empty. The 390 px result itself was not run.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/spec/idempotency-store.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/db/idempotency.service.ts`, `apps/api/test/idempotency-db.test.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/log-hygiene.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/common/redact.ts`, `apps/api/test/log-hygiene.test.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/map-empty-state.md`

> Status (checked against main 2026-12-18): built, code found: `media-map-empty` in `apps/web/src/pages/library/MediaGeo.test.tsx`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/map-route-planner.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/RoutePlanner.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/notification-personal-test-stability.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/notifications/notification-personal.controller.ts`, `apps/api/src/notifications/notification-personal.service.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/on-air-board.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/dashboard/on-air-board.controller.ts`, `apps/api/src/dashboard/on-air-board.rules.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/open-questions-to-answer.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/open-questions.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/owner-answers-2026-10-29.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/owner-answers-2026-11-04.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/page-help-bubble.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/PageHelp.test.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/phone-overflow-report.md`

> Status (checked against main 2026-12-18): built, code found: the failure message in `apps/web/e2e/dashboard.spec.ts` ("main dashboard on a phone") lists elements past the screen edge.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/row-keys-peek.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/RowKeys.test.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/rules.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/security-settings-role-access.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/893_security_settings_role_access.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/sidebar-collapse-all.md`

> Status (checked against main 2026-12-04): built, code found: `apps/web/src/components/Sidebar.tsx`, `sidebar.test.tsx` (`pmis.nav.collapsed`).

Named-artifact re-check 2026-12-18: 2 of 3 named artifacts found by that check. Not found: identifier-in-named-file `pmis.nav.collapsed`.

## `sham/docs/spec/site-requests-gate.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/825_site_requests_register.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/staff-registry.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/141_staff_registry_api.sql`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/state-chip-coverage.md`

> Status (checked against main 2026-12-04): built in part: `StateChip` is used in `apps/web/src/components/RegisterViews.tsx`. Coverage per screen was not checked.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/stories-auth-and-users.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-dashboard.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-document-library-and-uploads.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-logs.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-matrix.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-mobile-readiness.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-registers.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-templates-and-import.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-visibility.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/stories-workflow.md`

> Status (checked against main 2026-12-04): a requirements or decisions record (rules, stories, questions, answers). It has no single piece of code to check; the code and the tests are the current truth.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/spec/tab-strips-phone-fit.md`

> Status (checked against main 2026-12-04): built, code found: the Site sections tab strip in `apps/web/src/pages/Site.tsx` is a `tablist` with `overflow-x-auto`. The other strips named were not each checked.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/spec/table-adaptive-columns.md`

> Status (checked against main 2026-12-04): partly confirmed: the logical-direction rule has a test, `apps/web/src/styles/rtlLogical.test.ts`. The adaptive-column part was not found by name.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/table-multisort-pin.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/lib/multiSort.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/table-shared-rowpad.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/rowPadShared.test.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/visual-gate.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/e2e/visual-gate.spec.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/warehouse-materials-flow.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/WarehouseFlow.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/spec/warehouse-rma-supplier.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/1517_wh_rma_supplier_party.sql` (`wh_rma_create`, supplier party).

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/spec/warranty-default-months.md`

> Status (checked against main 2026-12-18): built, code found: `apps/api/src/dashboard/warranty-default-months.controller.ts`, `apps/api/src/dashboard/warranty-default-months.schema.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/specs/access-guide.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/AccessGuide.tsx`, `apps/web/src/lib/accessExplain.ts`.

Named-artifact re-check 2026-12-18: 2 of 2 named artifacts found by that check.

## `sham/docs/specs/c091-c092-roadmap-network.md`

> Status (checked against main 2026-12-04): built in part: `buildGantt` and `phase_scope` exist in code. Read-only analysis document.

Named-artifact re-check 2026-12-18: 0 of 2 named artifacts found by that check. Not found: identifier-in-named-file `buildGantt`; identifier-in-named-file `phase_scope`.

## `sham/docs/specs/card-swipe.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/CardSwipe.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/dashboard-curve-source.md`

> Status (checked against main 2026-12-04): appears built, 7 of 7 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/f3-meeting-action-links.md`

> Status (checked against main 2026-12-04): appears built, 10 of 10 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/f5-quality-snag-site.md`

> Status (checked against main 2026-12-04): appears built, 9 of 9 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/l2-link-suggest.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/l7-save-warnings.md`

> Status (checked against main 2026-12-04): appears built, 8 of 8 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/l8-site-relations-map.md`

> Status (checked against main 2026-12-04): appears built, 6 of 6 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/n058-find-replace.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/FindReplaceDialog.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/onair-celebration.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/components/OnAirCelebration.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/people-availability.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/lib/availability.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/personal-labels.md`

> Status (checked against main 2026-12-18): built, code found: `db/sql/739_personal_labels.sql`, route `/my-labels`.

Named-artifact re-check 2026-12-18: 1 of 2 named artifacts found by that check. Not found: route-in-App.tsx `/my-labels`.

## `sham/docs/specs/personal-record-templates.md`

> Status (checked against main 2026-12-04): appears built, 4 of 4 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/profile-edit-preview.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/profileEditPreview.test.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/profile-grid-helpers.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/lib/profileGrid.ts`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/role-dialog-tabs.md`

> Status (checked against main 2026-12-18): built, code found: `apps/web/src/pages/roleDialogTabs.test.tsx`.

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/role-list-meaning.md`

> Status (checked against main 2026-12-04): appears built, 3 of 3 identifiers and paths it names exist in the code.

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

## `sham/docs/specs/site-requests-register.md`

> Status: built since this spec was written (checked against main 2026-12-04): `db/sql/825_site_requests_register.sql`. Original status: spec only in this draft PR; the build follows on this branch. Stacked on #684 (field trip request, 0817) - it merges first; this PR changes nothing of 0817 in place (migrations are immutable once applied); every adjustment rides new migrations (0825+).

Named-artifact re-check 2026-12-18: 1 of 1 named artifacts found by that check.

## `sham/docs/specs/standard-context-menu.md`

> Status (checked against main 2026-12-18): built, code found: `RowActions` in `apps/web/src/components/RowActions.tsx`, `RowActions.test.tsx`.

Named-artifact re-check 2026-12-18: 3 of 3 named artifacts found by that check.

## `sham/docs/test-plans/uat-plan.md`

> Status (checked against main 2026-12-04): a procedure for the business users before go-live; it has no code to check. Not run yet as far as this repository shows (no recorded results).

Named-artifact re-check 2026-12-18: the line names no backticked path, identifier or route; nothing mechanical to re-check, archived as a historical record.

# Affected-preview before saving a setting (SL-7)

Migration 0941 (db/sql/941_setting_impact_preview.sql), contract 0.15.941. Additive, read-only, no table and no setting.

- **Existing previews, unchanged**: workflow version migration-preview and insert-preview, SLA rule-set preview, weight-set preview. Controlled lists already show where each value is used.
- **New**: `POST /settings/impact-preview` {key, body} for `tasks.idle_alert` (`preview_idle_alert(working_days, enabled)`: open tasks that become idle or stop being idle, with up to 10 samples) and `kanban.wip_limits` (the sites board's own column counts against the proposed limits).
- **Rights**: the right of the save of that setting (System Admin or a settings delegate for every region). Nothing widened. Nothing is written.
- **Screen**: the confirm step of Settings > Workflow > Idle tasks and Settings > Workflow > Board shows the counts above the reason. It never blocks the save; if it cannot be read the step says so. EN and AR, RTL.
- **Tests**: API `test/setting-impact.test.ts`, web `settingImpact.test.tsx`, Playwright `e2e/setting-impact.spec.ts` (EN/AR).
- **Third key, `contractors.performance`** (no migration, no new table, right or key): `ContractorPerformanceService.previewThresholds` runs the contractor report twice (saved and proposed thresholds) and returns counts per level, the number whose level changes and up to 10 samples. Needs the same `can_edit` as the save.
- **Fourth key, `dashboard.progress_rag`** (no migration, no new table, right or key): `ProgressRagService.previewRag` colours the figures of the latest `progress_snapshots` of the project and each region (SPI, progress against plan, and the weekly velocity of the actual curve with the forecast window and method settings) with the saved and the proposed thresholds, the same rule as the web `progressRag.ragTone`, and counts the flips worse and better per figure with up to 10 samples. A proposed value outside the catalogue ranges or with green below amber is refused with 422, as the save would.
- **Not built**: previews for other settings (add a key to the request when a setting needs one).

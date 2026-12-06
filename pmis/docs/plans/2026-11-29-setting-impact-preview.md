# Affected-preview before saving a setting (SL-7)

Migration 0941 (db/sql/941_setting_impact_preview.sql), contract 0.15.941. Additive, read-only, no table and no setting.

- **Existing previews, unchanged**: workflow version migration-preview and insert-preview, SLA rule-set preview, weight-set preview. Controlled lists already show where each value is used.
- **New**: `POST /settings/impact-preview` {key, body} for `tasks.idle_alert` (`preview_idle_alert(working_days, enabled)`: open tasks that become idle or stop being idle, with up to 10 samples) and `kanban.wip_limits` (the sites board's own column counts against the proposed limits).
- **Rights**: the right of the save of that setting (System Admin or a settings delegate for every region). Nothing widened. Nothing is written.
- **Screen**: the confirm step of Settings > Workflow > Idle tasks and Settings > Workflow > Board shows the counts above the reason. It never blocks the save; if it cannot be read the step says so. EN and AR, RTL.
- **Tests**: API `test/setting-impact.test.ts`, web `settingImpact.test.tsx`, Playwright `e2e/setting-impact.spec.ts` (EN/AR).
- **Third key, `contractors.performance`** (no migration, no new table, right or key): `ContractorPerformanceService.previewThresholds` runs the contractor report twice (saved and proposed thresholds) and returns counts per level, the number whose level changes and up to 10 samples. Needs the same `can_edit` as the save.
- **Not built**: previews for other settings (add a key to the request when a setting needs one).

## Follow-up (4101): health bands and expiry radar
- `dashboard.health_bands` `{green, amber}`: the latest weekly snapshot of the health index (global and per region) coloured by the saved and by the proposed bands; the live score is not recomputed, the preview names the snapshot date.
- `expiry.radar` `{enabled, registers}`: per register and date field, the approved current records (or active warehouse items) inside the notice window today (overdue days before to the longest lead after), saved against proposed, with those that enter and leave.
- Read-only, needs the right of the save; nothing stored. Migration 4101 (`preview_health_bands`, `preview_expiry_radar`), contract 0.15.4101.

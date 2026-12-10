## R2-3: planned against earned progress per region and per contractor (migration 0950, contract 0.15.950)

### إضافة
- `GET /dashboard/progress-groups?group=region|contractor` (read only, not audited): for each region or contractor, the planned curve (approved baseline dates) against the earned curve (approved milestone dates), weekly, with planned %, earned % and SPI at the reference date. Same scope as the other dashboard reads: the caller's `dashboard.view` regions, `region_id`, `project_phase`, `ref_date`.
- Dashboard card `ops_progress_groups` (catalogue patched in place, migration 0950), listed in Settings > Dashboard. Reuses `lib/scurve` drawing helpers.
- Earned progress is equal weight per milestone unit with a baseline. Units without a baseline are counted apart (`unbaselined`) and left out of the percentages.

### مفتوح
- Per-milestone weights editable in Settings (follow-up; today equal weights, the rules function already takes a weight map).

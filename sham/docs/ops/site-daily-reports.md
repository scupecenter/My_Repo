# Site Daily Report register (GR-1, migration 1770)

One report per site and day: crew size, work done, actual progress, weather, delay reason, materials received. Planned work stays in the Daily Plan; this register holds the actuals.

- Key and module: `site_daily_reports`. Two approval levels, several records per site. Template: `TPL-SITE-DAILY-REPORTS`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`site_daily_reports`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends the Daily Plan (planned) with actuals by link, standing rule decGRR; the Daily Plan itself is unchanged. Follow-ups named on this row: planned versus actual comparison on the dashboard and in the Report Center, and photo slots on the report. Weather and delay reasons are Settings lists. No permission change: no grant seeded, Matrix row empty. No security settings touched.

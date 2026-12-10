# Site Daily Report register (GR-1, migration 1770)

One report per site and day: crew size, work done, actual progress, weather, delay reason, materials received. Planned work stays in the Daily Plan; this register holds the actuals.

- Key and module: `site_daily_reports`. Two approval levels, several records per site. Template: `TPL-SITE-DAILY-REPORTS`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`site_daily_reports`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends the Daily Plan (planned) with actuals by link, standing rule decGRR; the Daily Plan itself is unchanged. Follow-ups named on this row: planned versus actual comparison on the dashboard and in the Report Center, and photo slots on the report. Weather and delay reasons are Settings lists. No permission change: no grant seeded, Matrix row empty. No security settings touched.

## Equipment on site (migration 9793)

Save the report as a draft, then open **Equipment on site**. Add a line for each equipment entry. Pick an approved, current Tools & Equipment record you can see, enter a name, or do both. Enter the quantity, status, and optionally the hours used and a note. Status choices come from **Equipment status on site** in Settings > Dropdown lists. No line is required to submit a report.

Equipment edits require the same region, register edit right and entry eligibility as editing the report. The equipment save uses the exact report ETag and advances the report version for both equipment and report fields. Saves are audited. A replacement version starts with a copy of the previous version's lines; editing the copy does not change the version in force. Resetting a report removes its equipment with it.

This slice does not add a contractor signature or change the approval path.

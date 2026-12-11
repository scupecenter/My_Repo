# Health badge intelligence (C5-10, v2)

## One source, one number

The current score is always the dashboard rollup's own health computation,
served by the one endpoint `GET /dashboard/health` (M5-6). This build adds
no second computation: it stores the daily snapshot of that number, serves
the move against the previous day, and notifies on a change.

- A **site's score is its region's score**. The rollup has no per-site
  score, so the site trend is the region trend for that site, and recording
  a site also records its region.
- The **project trend is the rollup score itself**.
- The **portfolio rollup arrows** come from one regions-trend call for the
  regions on screen.

## History (migration 10540)

Three daily snapshot tables, one row per site / region / project and day
(`UNIQUE (…, computed_date)`):

- `site_health_history` — site, score, band, factors (the rollup
  components of that day), computed_at.
- `region_health_history` — region, score, band, computed_at.
- `project_health_history` — project key (`'project'`; one project rollup
  on main, the column kept for a future multi-project rollup), score, band,
  factors, computed_at.

The snapshot is **recorded on read**: the trend endpoint records today's
row, then reads the previous day. No scheduler and no background job is
involved, and the second read the same day never duplicates the row
(`ON CONFLICT … DO UPDATE`).

Readers (all `SECURITY DEFINER`, dashboard.view, region scope where it
applies): `site_health_record`, `region_health_record`,
`project_health_record` (each returns score, band, previous score/band,
direction `up | down | flat | none`, delta), `site_health_history_json`,
`region_health_history_json`, `project_health_history_json`,
`region_health_previous_json` (one call for the portfolio arrows; regions
outside the caller's scope are omitted, never an error).

## Trend arrow and last computed

The chip (M5-6) keeps showing the number and band; the trend arrow beside
it shows the signed delta and the last computed time. The tooltip names
every counted factor (the rollup components — never hidden) and says when
the number is stale. The stale days come from the alerts setting
(default 7). No arrow renders when there is no previous day to compare
with. The chip hides under the same rules as before: the personal
`health_chip` extra off, no dashboard right, or no score yet.

## Score-change alerts (migration 10541)

Setting `dashboard.health_alerts` (seeded off): `{enabled: false,
threshold: 10, stale_days: 7}`. The alert fires when the recorded score
changes band **or** moves by at least the threshold points.

- **Recipients**: the site followers (`watches` entity_type `site`, in
  scope for the site's region). Sites have no user-owner column, so
  followers are the only audience. Project alerts go to the System Admins
  (`notify_admin_ids()`), the only well-defined audience for the global
  rollup.
- **One notification per user, site and day**: the daily digest row
  (`health_score_alerts`) counts the moves; a later move the same day
  updates the unread notification's body instead of sending another.
  Delivery is `notify_emit` with dedupe `title_window` 1 day, kind
  `health_score_changed` (title `Health score changed: <site code> <name>`
  / `Health score changed: Project`).
- **Audited**: one `health_score_alert` row per fired check, and one
  `health_alerts_update` row per settings save (reason, If-Match version,
  like the health bands).

## Endpoints

- `GET /dashboard/site-health/{site_id}/trend` — the site trend (404 for a
  site outside the caller's region scope, so it is not revealed).
- `GET /dashboard/site-health/{site_id}/history?limit=` — daily history,
  newest first.
- `GET /dashboard/site-health/regions-trend?ids=` — one call, 1 to 50
  regions.
- `GET /dashboard/project-health/trend`, `GET
  /dashboard/project-health/history` — the project rollup.
- `GET/PUT /settings/dashboard/health-alerts` — the setting (admin.settings
  edit, reason, If-Match, audited).

## What this build does not do

- No per-site score computation (there is none to compute from).
- No second history for the portfolio rollup: the region rows recorded
  with the site trends are the portfolio history.
- The notification catalogue entry (`notif_catalogue()`) for
  `health_score_changed` is not added here: the catalogue definition was
  not locatable in the repository files, and the kind is delivered whether
  or not it is catalogued (the unified module only logs it loudly when it
  is on, and the module defaults off). The entry belongs to the
  notifications owner: `{"kind":"health_score_changed","code":"health_score_changed","mandatory":false}`.
- No per-user hide of the trend (not in the spec — not invented).

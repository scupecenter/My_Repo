# Agile trend indicators (dashboard)

The burn-up, cumulative flow, velocity and cone of uncertainty of the dashboard all read `GET /project-status/agile-trend` (getProjectStatusAgileTrend).

- Source: the frozen weekly `site_snapshots` rows, grouped per snapshot date and overall status, with the Project Status item counts (done, applicable, planned) summed over the sites. Nothing is recomputed and a snapshot is never rewritten; counts are unweighted (the weighted completion percentage stays in `/project-status/snapshots`).
- Parameters: `from` and `to` (YYYY-MM-DD) and `region_id` (1 to 7), all validated (422).
- Access: `dashboard` view plus the PMO tab; a caller limited to some regions sees the sites of those regions only. No writes, nothing audited.
- Client: the S-curve card of the dashboard renders the four indicators from this endpoint.

# Health score chip (R2-15)

A small chip with the site health score and its colour beside the site name on the Site page. It reads
`GET /dashboard/site-health/{site_id}`, built with the chip (no migration: plain reads of the site's counting
tasks, document slots and snags, coloured by the existing health index bands of Settings > Dashboard,
`dashboard.health_bands`, green from 85 and amber from 70 by default).

- The score is the weighted mean of four factors, each 0 to 100: tasks (weight 40, the approved share of the
  counting tasks), documents (25, the approved share of the document slots; left out when the site has no
  slot), snags (20, the closed share of the snags; 100 when there is none) and delay (15, 100 minus the late
  share of the open tasks; 100 when none is open). The weights are re-scaled over the factors that have a value.
- Hover: the score, the band and the four factors. Click: opens the Dashboard.
- Hidden when the person cannot read the dashboard (403 `module_forbidden`; `dashboard.view` and `sites.view`
  are both needed and the site must sit in a region of both), the site is unknown or out of scope (404), the
  site is not scored yet (no counting task, or none has started; `score` and `band` are then null), or the
  switch is off.
- Setting: personal switch "Health score chip" in Settings > Screens > Interface > On this device. Stored on
  the device, default on. Hidden in print.
- Where it applies: Site page header. Where it does not (yet): the Sites list and Companies (contractor) need
  a list or aggregate endpoint; planned as follow-ups R2-15b.
- No permission or security logic changes: the endpoint reuses `dashboard.view` and `sites.view` and their
  regions, as the site map does.

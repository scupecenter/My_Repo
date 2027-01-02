# Portfolio insight: engagement, benchmarking, capability, contractor 360, coverage, lessons (points 29-33, 36)

Migration 10947 on the portfolio carrier, settings `portfolio.insight`, off by default.
Admin only chooses, activates and adds data; writes need admin.settings edit, a reason, and are audited;
admins are notified through the central notification engine when `notify_admins` is on.
Titles are bilingual: English (title_en) and Arabic (title_ar) — Stakeholder engagement, internal benchmarking,
communications capability map, Contractor 360, coverage layer, lessons for new projects.

- **29 Stakeholder engagement** (`stakeholder_engagements`): stakeholder and organisation (EN/AR), kind
  (meeting/consultation/notice/workshop/escalation/agreement/complaint), influence and interest (1-5),
  sentiment, planned/held dates, owner, next action and its due date. `stakeholder_engagement_json()`
  reports overdue actions, sentiment counts and the influence/interest quadrants.
- **30 Internal benchmarking** (`benchmark_metrics`): own scopes only (region/project/contractor/site
  type/wave), never external data. `benchmark_json(metric, period)` ranks scopes above the configured
  minimum sample, with median, best and gaps to both, honouring higher/lower-is-better.
- **31 Telecom capability map** (`telecom_capabilities`): domain (radio access, core network, transmission,
  optical_fiber, grid_power, civil works, site acquisition, operations, digital), maturity and target
  (0-5), owner, evidence and assessment date. `capability_map_json()` summarises each domain against target.
- **32 Contractor 360 aggregation** (`contractor_360_json()`): computed on read from the existing sources
  only — external parties, issues/quality/procurement registers, snags, active contracts — nothing new is
  typed or stored. Score 0-100 (quality, overdue snags, open issues, active contract), null below the
  configured minimum sample.
- **33 Coverage layer on the existing map** (`site_coverage_profiles`): technology, radius (profile or the
  configured default), sectors, azimuth, on-air date and status per site. `coverage_layer_json()` joins the
  site coordinates the existing site map already draws (same valid-coordinate bounds), so the layer renders
  on that map; no second map is built.
- **36 Lessons linked to new projects** (`lesson_project_links`): `lessons_for_new_project_json(project,
  category)` lists approved Lessons Learned from the existing register with the link state for the new
  project (suggested/accepted/applied/not applicable, outcome). Linking only — merging carriers is separate.
  While off, every function answers `not_found`.

HTTP surface (0.15.10947): `GET`/`PUT /settings/dashboard/portfolio-insight` (read dashboard.view;
write admin.settings edit, reason, If-Match, audited), `GET /portfolio/insight` and the
stakeholder-engagement, benchmark, capability-map, contractor-360, coverage-layer and lessons
reads, and `POST /portfolio/insight/{kind}` (admin.settings edit, reason, audited, central
notifications) — all over the database doors above, no second implementation. The PMO page shows
the insight section only while `portfolio.insight` is enabled; while off it does not mount or
query, and the data doors answer 404 `not_found`.

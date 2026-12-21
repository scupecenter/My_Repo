# Launch waves, material readiness, scenario compare/promote (points 26-28)

Migration 10946 on the WBS/what-if carrier, settings `launch.scenario`, off by default.
Admin only chooses, activates and adds data; writes need admin.settings edit, a reason, and are audited;
admins are notified through the central notification engine when `notify_admins` is on.
Titles are bilingual: English (title_en) and Arabic (title_ar) — "Launch wave", "Material readiness", "Scenario", "Approved plan".

- **26 Launch waves** (`launch_waves`, `launch_wave_sites`): wave number, project/region, planned window,
  site-count target, owner and status (draft → planned → launched → in progress → completed/cancelled);
  each site in the wave carries its sequence, planned date, blocker and status.
- **27 Material readiness by site/wave** (`material_readiness`): required vs delivered quantity per material,
  site and wave, unit and needed-by date. `material_readiness_json(wave)` reports readiness percent
  (delivered capped at required) by site and by wave, blocked and overdue lines, banded by
  `material_amber_pct` / `material_ready_pct`.
- **28 Scenario compare/promote** (`plan_scenarios`): cost, finish date, site count, risk and benefit scores.
  `scenario_compare_json(codes)` compares side by side with deltas against the first code (the baseline
  choice) and the configured weights (cost/time/risk/benefit). Approval and promotion require
  `scenario_can_approve()` — the can_approve right (settings-edit admin, all regions). While
  `require_approved_before_promote` is on, only an approved scenario can be promoted; promoting supersedes
  the previously promoted scenario of the same project, so there is exactly one approved plan per project.
  While off, every function answers `not_found`.

## 2026-12-11: Work breakdown structure with what-if simulation and resource levelling (PMO-06)

### Added
- A hierarchical work breakdown structure for each site: work packages with levels and FS/SS/FF/SF dependencies with lag, durations in working days on the default work calendar, effort, skill and an optional link to a baseline milestone. The critical path is computed against the current approved baseline version.
- Schedule simulation with the same three what-if adjustment types at work-package level: supply delay, node shift, or extra crews. Nothing is written to the plan when it runs; one log row is saved per run. The adjustments of a saved what-if scenario can be read when its schedules exist.
- A resource-levelling preview against the capacity plan: the weekly demand per skill with the proposed moves only; nothing is applied, and transfer happens through the normal node save. Migration 9648.

### Changed
- Off by default: the `ui.features.pmo_wbs` section is closed, the screen is hidden and the `/pmo-wbs/*` routes return 404 while it is closed.

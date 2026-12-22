## Milestone weight suggestion and dashboard display

### Added
- The workflow editor shows an auto-suggested milestone weight (the sum of its counting task weights) next to the weight field, with the difference from the current weight and a warning when the task sum is over 100. It is advice only and is never applied automatically; applying it is an explicit click through the existing weight endpoint (draft only, reason, audit).
- Settings > Dashboard gains the milestone weight suggestion switches (show the suggestion, show the difference, warn over 100, offer the apply action; all on by default, own save, reason and audit).
- The dashboard progress detail shows each milestone's weight next to the sum of its counting task weights, in the headline milestones, the pipeline nodes and each region's `by_milestone_detail` (the `by_milestone` counts are unchanged).

### Changed
- The milestone weight stays display only: it never enters progress math, and PMO progress keeps using task weights.

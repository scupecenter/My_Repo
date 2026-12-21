## Milestone weight, display only

### Added
- A milestone can carry an explicit weight (percent, 0–100, in a weight group), set in a draft version; the Studio milestone form shows it and the milestones list shows a weight column.
- `GET /workflow/versions/{version}/milestone-weights` lists every milestone with its weight and the sum of the weights of its counting tasks; the version JSON lists the same.

### Changed
- The weight is display only: it never enters progress math, and the publish gate reads task weights alone. PMO progress and EVM keep using task weights until the computational version lands (deferred to a later stage).

### Open
- The computational version of the milestone weight (derived from the sum of the milestone's counting task weights, entering the weight totals and the publish gate) is deferred to a later stage.

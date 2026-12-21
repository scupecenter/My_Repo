## 2026-12-04: "Uplink site not ready" as an automatic issue reason

### Added
- Every site under execution whose uplink site is not On-Air now appears among the "stopped sites" rows (`GET /issues/stopped-rows`) under the "Telecom equipment" category with the reason "Uplink site not ready". One row per site: a site that has a late or rejected task keeps its row and carries the uplink marker.
- The rows appear in a read-only panel above the current Issues register, with no new page.
- The row closes automatically when the uplink site goes On-Air, or the site finishes or is cancelled, or the uplink site changes.

### Decisions
- The rows are computed, not stored (as in the stopped-rows decision), so there is no duplication and no cleanup. No migration, table, setting or new permission.

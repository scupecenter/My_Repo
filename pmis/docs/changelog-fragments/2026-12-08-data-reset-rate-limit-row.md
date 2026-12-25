## docs: data-reset.md decision row for rate_limit_events

### Changed
- Docs only. `docs/ops/data-reset.md` now has the decision row for `rate_limit_events` (migration 1380): KEEP, transient request state with no site data. The data_reset_plan() patch and the REVOKE line already exist; no change to them.

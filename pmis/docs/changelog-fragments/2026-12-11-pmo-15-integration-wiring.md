# 2026-12-11 — PMO integration wiring (PMO-15, migration 9614, contract 0.15.9614)

- The connector registry (`pmo_connectors`): ERP (#3781/#3854), Dashboard screens (#3784), Connect
  (#3812/#3813/#3814), mobile (#3856) and OData/BI feed (#3849), each with its state, health and
  error state. All five start pending with `unmerged_dependency` — every source PR is open and
  unmerged — and a state changes only through the guarded, audited writer.
- The wiring verification (`GET /pmo-integration/wiring`, `POST /pmo-integration/wiring/verify`):
  all 13 PMO modules and all 11 cross-module links (intake → gates → allocation → WBS → finance →
  risk → reports → export → contracts → benefits → PMO type) with live probes; a link is verified
  only when both ends exist. Each verify run is journaled in `pmo_wiring_checks`.
- The unified error states (`GET /pmo-integration/error-states`): one entry per module, link and
  connector that is not verified. Dashboard rule: show data-unavailable, never zero.
- Settings > Screens > PMO integration: the registry, the checklist and the state change (reason,
  audit). Migration-number plan recorded in the spec: 9612 is claimed by six PRs, 9613 by two,
  9794 by two — only one per number keeps it; the others renumber at merge time. 9614 is free.

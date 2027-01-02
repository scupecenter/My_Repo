# 2026-12-11 — PMO integration wiring (PMO-15, migration 9614, contract 0.15.9614)

- The connector registry (`pmo_connectors`): ERP (#3862), Dashboard screens (#3784), Connect
  (#3812/#3813/#3814), mobile (#3856) and OData/BI feed (#3849), each with a live database probe,
  its state, health and error state. The effective state is probe-derived on every read — an
  absent capability is pending with `unmerged_dependency`, a present one is active (ERP
  not_configured until a link exists, the web-only dashboard state set by a settings admin) —
  and a state changes only through the guarded, audited writer.
- The wiring verification (`GET /pmo-integration/wiring`, `POST /pmo-integration/wiring/verify`):
  all 13 PMO modules and all 11 cross-module links (intake → gates → allocation → WBS → finance →
  risk → reports → export → contracts → benefits → PMO type) with live probes and per-link flow
  checks; a link is verified only when both ends exist and its flow query runs (flow_proven, with
  the flowing rows as flow_rows). Each verify run is journaled in `pmo_wiring_checks`.
- The unified error states (`GET /pmo-integration/error-states`): one entry per module, link and
  connector that is not verified. Dashboard rule: show data-unavailable, never zero.
- Settings > Screens > PMO integration: the registry, the checklist and the state change (reason,
  audit). Migration numbers renumbered 2026-12-12 (spec §5): 9612 stays with #3863, #3868 is 9647,
  #3866 is 9630, #3864 is 9628, #3867 is 9636, #3865 is 9629; 9613 stays with #3872, #3873 is
  9648; 9794 stays with #3869, #3874 is 9649. 9614 is free.

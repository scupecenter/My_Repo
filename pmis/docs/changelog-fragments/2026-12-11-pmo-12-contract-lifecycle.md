## 2026-12-11 (PMO-12): Contract lifecycle

### Added
- The contract lifecycle (migration 9636): draft, award, active, amendments, renewal and closure, with the state machine enforced in the API and by a database trigger.
- Contract amendments with approval and apply: applying an amendment moves its value change and new end date onto the contract and records the event; renewal is a renewal amendment that returns the contract to active.
- Expiry and renewal alerts from a live view, classified by the settings (expiry warning, renewal warning, critical window).
- The Contract lifecycle page (`/contract-lifecycle`): summary, alerts, filterable table, detail with contractor, site and advance links, amendments and history.
- Settings in `ui.features` (Settings > Screens > Contract lifecycle): expiry and renewal warning days, critical window, default currency, amendment approval levels, reason required; and the PMO type setting (`pmo.type`: Supportive, Controlling, Directive, Strategic — a setting only, it gates no feature).
- The lifecycle reads the contractor records, sites and finance advances; it rebuilds and writes none of them.

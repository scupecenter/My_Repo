# Plan: widget and KPI registry (ENG-26)

1. Audit (done, see the spec).
2. Migration 3090: setting, reader, guarded writer. Mirror byte-identical.
3. API: `GET /widget-registry`, `PUT /settings/widget-registry`.
4. Web engine `lib/widgetRegistry.ts` with parity tests (OFF returns the same list).
5. Wire hubs and KPI tiles; Settings card; EN/AR strings; contract and schema.
6. Not in this PR: moving the per-user layout tables (3) or the card renderers (6) into SQL. They are already one model; the registry lists them.

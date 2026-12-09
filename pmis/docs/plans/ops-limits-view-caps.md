# Plan: List and view caps as limits (migration 4010)

1. Migration 4010 + identical mirror: patch `ops_limits_catalogue()` in place.
2. API: `limit()` read in data-hub, logs, filter-catalog and entity-related services; defaults in `OPS_LIMIT_DEFAULTS`.
3. Web: mock catalogue, en/ar labels, enum in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

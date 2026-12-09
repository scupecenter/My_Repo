# Plan: Assignment-copy and import-note caps as limits (migration 4012)

1. Migration 4012 + identical mirror: patch `ops_limits_catalogue()` in place.
2. API: `limit()` read in the assignments service and the master-import register sheets; defaults in `OPS_LIMIT_DEFAULTS`.
3. Web: mock catalogue, en/ar labels, enum in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

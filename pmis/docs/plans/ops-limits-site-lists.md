# Plan: Site ID list caps as limits (migration 4006)

1. Migration 4006 + identical mirror: patch `ops_limits_catalogue()` in place.
2. API: `limit()` read in site-search, grid, sites and templates services; defaults in `OPS_LIMIT_DEFAULTS`.
3. Web: mock catalogue, en/ar labels, pasted-search message without the number, enum in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

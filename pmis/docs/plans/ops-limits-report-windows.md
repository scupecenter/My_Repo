# Plan: Report windows as limits (migration 4011)

1. Migration 4011 + identical mirror: patch `ops_limits_catalogue()` in place.
2. API: `limit()` read in progress-curve and weekly-pack services; defaults in `OPS_LIMIT_DEFAULTS`; the curve request ceiling (26) stays in code.
3. Web: mock catalogue, en/ar labels and the new `weeks` unit, enums in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

# Plan: reset and self-service attempt caps as limits (migration 4007)

1. Migration 4007 + identical mirror: patch `ops_limits_catalogue()` in place.
2. API: the three services read `limit()`; the old exported constants are removed (no other user); defaults in `OPS_LIMIT_DEFAULTS`.
3. Web: mock catalogue, en/ar labels, unit_minutes, enum in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

# Plan: public cap, PDF and outbound limits (migration 4008)

1. Migration 4008 + identical mirror: patch `ops_limits_catalogue()` in place.
2. API: four services read `limit()`; old constants removed; defaults in `OPS_LIMIT_DEFAULTS`.
3. Web: mock catalogue, en/ar labels, unit_renders, enum in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

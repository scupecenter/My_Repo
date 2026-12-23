# Plan: reset link, outbound retry and backup windows as limits (migration 4017)

1. Migration 4017 + identical mirror: patch `ops_limits_catalogue()` and four functions in place.
2. API: the reset e-mail reads the live link minutes; defaults in `OPS_LIMIT_DEFAULTS`; test of catalogue values and ranges.
3. Web: mock catalogue, en/ar labels, enum in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

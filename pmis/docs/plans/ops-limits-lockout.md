# Plan: lockout and sign-in windows as limits (migration 4005)

1. Migration 4005 + identical mirror: patch `ops_limits_catalogue()` and seven sign-in functions from their live definitions. `check-mirrors.sh` passes.
2. API: defaults added to `OPS_LIMIT_DEFAULTS` (the defaults test compares them with the SQL catalogue). Test: catalogue values and ranges.
3. Web: mock catalogue, en/ar labels and hints, unit_minutes, lock messages without the number, openapi and schema.d.ts key enum.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

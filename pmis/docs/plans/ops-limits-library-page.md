# Plan: largest archive page as a limit (migration 4009)

1. Migration 4009 + identical mirror: patch `ops_limits_catalogue()` in place.
2. API: `library.service.ts` reads `limit('library.page_max')`; default in `OPS_LIMIT_DEFAULTS`.
3. Web: mock catalogue, en/ar labels, enum in openapi and schema.d.ts.
4. Docs: spec, relations-map, HANDOVER, Arabic changelog fragment.

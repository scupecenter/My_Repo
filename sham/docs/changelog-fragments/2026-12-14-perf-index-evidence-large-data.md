# Perf index-evidence gate + large-data acceptance (PERF-20261213-11/12)

- `tools/perf/index-evidence.mjs`: a candidate index is accepted only with
  measured pg_stat_statements evidence (calls/mean thresholds), before/after
  read gain and write cost inside budget, and measured size; speculative or
  unmeasured candidates reject with named reasons (11).
- `apps/web/e2e/perf-large-data.spec.ts`: opt-in acceptance under mobile
  viewport + 4x CPU + slow-4G throttling with thousands of projects/sites
  served by route interception, asserting the surface becomes usable (12).

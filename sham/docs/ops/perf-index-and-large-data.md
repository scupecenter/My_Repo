# Index evidence and large-data acceptance (PERF-20261213-11/12)

## 11 — indexes only from proven slow queries

1. Collect evidence with `tools/perf/slow-query-report.sql` after the
   operator enables `pg_stat_statements` (restart step, not a migration).
2. For each candidate, record normalized query, calls, mean ms and total
   share, then measure before/after read ms, write ms and index size on a
   representative copy.
3. Gate the candidate: `node tools/perf/index-evidence.mjs candidate.json`.
   Exit 0 accepts; exit 1 rejects with reasons (speculative, below slow-query
   threshold, read gain too small, write cost or size over budget). No index
   migration is written for a rejected candidate. Thresholds are data in the
   candidate file, defaults in the tool.
4. Accepted candidates still land as ordinary migrations with the evidence
   file attached to the change; re-measure after deploy and drop indexes the
   report later shows unused.

## 12 — mobile, slow network, large data

`PERF_LARGE_DATA=1 PERF_ROWS=5000 npx playwright test e2e/perf-large-data.spec.ts`
renders thousands of projects/sites (route-intercepted, no production data,
no writes) on a mid-range mobile viewport with 4x CPU throttling and slow-4G
network, asserting usability and logging time-to-usable. Budget verdicts stay
warn-first (`docs/ops/perf-budgets.md`); enforcement waits for a measured
baseline. The login Web-Vitals spec (`perf-vitals.spec.ts`) covers LCP/INP/CLS;
this spec covers the large-list surface those vitals do not reach.

# Architecture item 20: performance proven at thousands, blocking budgets

- Large-data measurement (5,000 sites / 2,000 projects) now asserts a blocking
  median budget (default 2000 ms, `LARGE_DATA_BUDGET_MS`, 0 = documented
  report-only first run) instead of report-only timings.
- `tools/perf/check-perf-budgets.mjs --large-data <report.json>` judges the
  report blocking even in warn mode; below-thousands scale or a missing path
  fails. Budgets live in `perf-budgets.json` (`largeData`) as raisable settings.
- Load test defaults to 5,000 sites (`LOAD_SITES` raisable, no cap). Indexes
  remain evidence-only (proven slow query) and N+1 detection stays per request.

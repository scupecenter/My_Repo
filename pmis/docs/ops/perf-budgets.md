# Performance budgets: bundle, Web Vitals, large data, slow queries

Warn-first measurement so performance regressions become visible before they
can block anyone. Nothing here changes runtime behaviour: no general cache,
no optimistic updates, no streaming, no presentation changes. Configuration
lives in `tools/perf/perf-budgets.json`; the evaluator is
`tools/perf/check-perf-budgets.mjs` (tests:
`tools/perf/check-perf-budgets.test.mjs`, run in CI).

## What CI measures (job: Performance budgets, warn-first)

- **Bundle**: production `vite build` output, total and largest assets, raw
  and gzip. Reported every run as the `perf-budget-reports` artifact.
- **Web Vitals**: the built app (mock layer on, `vite preview`, never the dev
  server) on a mid-range mobile profile: 412x823 CSS px, deviceScaleFactor
  2.625, touch, 4x CPU throttling.
  - **Slow 4G** (1.6 Mbps down, 750 Kbps up, 150 ms latency) is the budgeted
    profile: **LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1**, median of 3 runs
    (`PERF_RUNS`). One slow outlier cannot fail the median.
  - **Slow 3G** (400 Kbps down/up, 400 ms latency) is measured and published
    report-only; it is never judged.
  - INP is a lab proxy: the longest Event Timing duration of a real
    interaction (typing on the sign-in screen). It is not field INP.
  - The capture spec (`apps/web/e2e/perf-vitals.spec.ts`) is opt-in
    (`PERF_VITALS=1`); the normal e2e suite skips it.

## Warn first, enforce after a baseline

1. `mode: "warn"` (current): over-budget results print `::warning::` and the
   job passes. A merge is never blocked by these budgets.
2. Baseline: collect the `perf-budget-reports` artifacts from at least
   **10 main-branch runs**. Record the median bundle total gzip and vitals
   medians in `baseline` in `perf-budgets.json`, set
   `baseline.established: true`.
3. Enforcement is a separate reviewed change: set `mode: "enforce"`. Even
   then, enforcement without an established baseline is automatically
   downgraded to warn by the tool, and the bundle gate is a regression gate
   (total gzip more than `bundle.regressionWarnPct`, default 10%, over the
   baseline), not an invented absolute cap.
4. **Exemptions** are documented in the config, never silent: each needs
   `metric`, optional `profile`/`route`, `reason`, `approvedBy` and
   `expires` (YYYY-MM-DD). An expired or incomplete exemption is ignored and
   the budget applies again. There are currently no exemptions.

## Large data: thousands of projects and sites

`apps/api/test/large-data-perf.test.ts` seeds 5,000 sites (the proven
`dash-seed.sql` generator) and 2,000 projects, then reports median-of-3
timings for `/dashboard`, `/dashboard/site-map`,
`/project-status?group_by=region`, `/sites?limit=50` and `/search?q=LD`.
Correctness (counts, HTTP 200) is asserted and, since architecture item 20,
the median budget is **blocking**: every path median must be <= 2000 ms
(`largeData.medianBudgetMs` in `perf-budgets.json`, raisable by reviewed
change with the measured report attached; `LARGE_DATA_BUDGET_MS=0` is the
documented report-only escape for a first run on new hardware). The JSON
report is judged the same way, blocking even in warn mode:
`node tools/perf/check-perf-budgets.mjs --large-data /tmp/large-data.json`.
A run below 5,000 sites / 2,000 projects, or missing a path, also fails.
Opt-in because seeding takes minutes; throwaway test database only:

```
cd pmis/apps/api
LARGE_DATA_PERF=1 LARGE_DATA_OUT=/tmp/large-data.json npx vitest run test/large-data-perf.test.ts
```

Knobs: `LARGE_DATA_SITES`, `LARGE_DATA_PROJECTS`, `LARGE_DATA_RUNS`,
`LARGE_DATA_BUDGET_MS` — all raisable, no system cap on sites/projects
(the ops-limits catalogue maxima are settings an admin raises, e.g.
`prefill.max_sites`). The existing `dashboard-perf` suite keeps its hard
2 s budget at 1,000 sites; this is the thousands-scale gate above it.
Indexes still come only from proven slow queries (`index-evidence.mjs` +
`slow-query-report.sql`), and N+1 shapes are detected per request
(`api-perf` samples) — no speculative index, no parallel engine.

## Indexes: evidence only, no speculative indexes

**No index is added by this change.** There is no measured slow-query
evidence in the repository or CI yet (`pg_stat_statements` is not wired), so
adding an index now would be guesswork. Instead, the measurement path is:

1. Operator enables evidence (needs a restart, so it is not a migration):
   `shared_preload_libraries = 'pg_stat_statements'`, then once per database
   `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;`
2. `psql "$DATABASE_URL" -f tools/perf/slow-query-report.sql` — read-only:
   slowest statements by total time, table read/write balance, existing
   index use/size, statistics freshness. It creates nothing.
3. A statement is an index **candidate** only past the thresholds in
   `perf-budgets.json` (`slowQuery.candidateThresholds`: calls >= 100,
   mean >= 50 ms, >= 1% of total recorded time), on representative data.
4. Acceptance for a candidate index, all recorded in the change that adds it:
   - `EXPLAIN (ANALYZE, BUFFERS)` of the exact statement **before and after**
     on representative data volume, showing the plan change and time saved;
   - read benefit quantified (mean/total ms, buffers) against **write cost**
     measured the same way (insert/update batch timing with and without the
     index, index size from `pg_relation_size`);
   - created with `CREATE INDEX CONCURRENTLY` in its own migration step, with
     the rollback (`DROP INDEX CONCURRENTLY`) written down;
   - re-run of the slow-query report after deployment showing the statement
     improved, or the index is removed.
5. Never-used indexes from section 3 of the report (`idx_scan = 0` over a
   representative window) are removal candidates under the same evidence
   rule, in reverse.

## Connect Mobile (inside the Capacitor app)

The mobile rules and their evidence live in
`docs/spec/connect-mobile-performance.md`: debounced search/filter with
stale-request abort, duplicate-request prevention (react-query for API
reads, the mobile coordinator for registration/sync), fixed-dimension
skeletons, smaller/lazy images, and slow-network classification with a
warn-first p75 request budget of 2500 ms. This job runs the
connectmobile contract tests (including Slow 3G/4G simulation) beside
the bundle/vitals measurement.

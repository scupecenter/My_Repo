# U-23: one metric registry behind dashboard, reports, hubs and packs (step 1)

Source: unification proposal U-23 (unification-opportunities-2026-12-02). Approved by Ahmed; built by the idle-agent assignment. XL item, built one family at a time.

## Spec
`metric_catalogue()` (migration 4032, no table) lists every metric of the family it covers, as it exists today: code, family, question, labels (en, ar), unit, definition, scope, permission, period parameters, consumers (the endpoints that serve it). The pattern is `progress_rag_catalogue()`.

Step 1 covers the reports and dashboard metrics already built and read from the contract: state_durations, time_in_level, stage_times (one question, `time_in_state`), workload, issues_trend, progress_curve, data_quality.

The catalogue describes. It changes no endpoint, figure, permission or definition. The three `time_in_state` entries are the overlap the proposal names; the catalogue makes it visible and gives it one place for the definition.

## Plan
1. Step 1 (this PR): the catalogue and its test (every consumer is an endpoint of `openapi.yaml`, codes unique, every entry has a definition).
2. Step 2: family `time_in_state`: one SQL source for the working-days maths behind `state-durations`, `time-in-state` and `stage-times`, so a figure that appears in two places is the same number (output of each endpoint stays identical, proven by the existing tests).
3. Step 3: `workload` page against `/reports/workload`; then dashboard cards, hub widgets and the weekly pack, one family per PR.
4. Period compare (`dashboard-compare-all-places`) reads the catalogue once the families share their source.

## Not changed
No table, role, permission, setting key. One `EXECUTE` grant for the new static function (definer and application role), approved as convention.

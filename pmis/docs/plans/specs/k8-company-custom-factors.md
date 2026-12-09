# Spec: custom company score factors read from existing records (K8)

Status (checked against main 2026-12-09): 8 of 8 points executed, 0 open.


Status: Built in this PR (API; the Settings screen and the Score tab lines are in #669). Source: the integrated companies proposal, item 4. Requirement text: docs/plans/2026-11-28-companies-report-center-automation.md, row K8.

## Depends on
K5 (#651, migration 0878, all factors computed, nothing typed). K8 adds a factor whose value is one measure of a closed list the engine already computes from existing records, so schedule, cost of delay and responsiveness stay as K5 defines them.

## Design as built (additive, migration 1180, mirror db/sql/1180)
1. Setting `company_score_custom` (one row, ETag version, audited as `company_score_custom`): up to 20 factors with code (new, not a built-in), EN and AR label, `measure`, `good` and `bad` limits (different numbers), `weight` 1 to 50, `party_types` (company types it applies to, empty = all) and `enabled`.
2. No formulas and no code. The measure is one of ten fixed names: snags_overdue_pct, snags_returned_pct, quality_fail_pct, orders_open_pct, tasks_late_pct, late_days, issue_delay_days, sites_started_in_time_pct, avg_days_access_to_start, avg_days_assigned_to_access. Each is a number the K5 engine already reads from snags, inspections, orders, SLA tasks and access permits. The database checks the list; no query is built from text.
3. Value: `good` maps to 100 and `bad` to 0, linear and clamped, in either direction. A measure below the least sample (`min_sample`) has no value; the factor is left out and the others re-weighted, as in K5.
4. Weights: the enabled custom weights (together at most 50) are taken from the built-in factors in proportion, so the K5 weights still add up to 100 in Settings. Nothing is deleted: switch a factor off.
5. API: `GET/PUT /settings/company-score/custom-factors` (reason, If-Match, System Admin or all-regions settings delegate; the same right as the K5 settings). `GET /companies/{id}/score` and the ranking list the custom factors with `source: custom`.
6. Web: the Settings screen and the Score tab lines follow the K5 web part; labels EN and AR are already in the data.

## Safety
Additive. Reads only; no write to any register. No permission, role or default change. No AI. Nothing public. No CHANGELOG.md or contract `version:` edit.

## Open questions (not blocking)
1. The ten measures are the ones the engine holds today; more can be added by code as the engine reads more records.
2. A custom factor does not replace a built-in one; to drop a built-in, set its weight to 0 in the K5 settings.

## Tests
API: engine (limits both directions, least sample, weight scaling, off or other company type) and the endpoints (validation, reason, If-Match, audit, shown in the score). Not run locally: the API DB tests (CI).

Docs in this PR: this spec, HANDOVER, relations-map, openapi paths and Versions line.
Arabic changelog entry (PR body only): عوامل تقييم مخصصة تُقرأ من السجلات الموجودة: قياس من قائمة مغلقة مع حدّي جيد/سيئ ووزن، بلا كود ولا صيغ.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Setting company_score_custom: up to 20 factors with code, EN/AR label, measure, good/bad limits, weight 1 to 50, party_types, enabled; audited | 1180_company_score_custom; company-score-custom.test.ts |
| 2 | Measure is one of ten fixed names checked by the database, no formulas | 1180_company_score_custom (snags_overdue_pct and the other nine) |
| 3 | Value: good=100, bad=0, linear clamped; below least sample the factor is left out and others re-weighted | company-score-custom.test.ts |
| 4 | Weights: enabled custom weights (max 50) taken proportionally from built-ins so K5 still sums to 100 | company-score-custom.test.ts |
| 5 | API GET/PUT /settings/company-score/custom-factors (reason, If-Match, admin or all-regions delegate); score and ranking list custom factors with source custom | openapi 0.15.1180 entry; company-score-custom.test.ts |
| 6 | Web: Settings screen and Score tab lines | components/CustomFactorsSettings.tsx; CompanyScoreCard.tsx and CompanyScoreRanking.tsx render factors |
| 7 | Tests (limits both directions, least sample, weight scaling, endpoints validation, reason, If-Match, audit) | apps/api/test/company-score-custom.test.ts |
| 8 | Docs: spec, HANDOVER, relations-map, openapi paths and Versions line | openapi 0.15.1180 entry present |

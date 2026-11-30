# Spec: monthly frozen company score history and trend (K7)

Status: Built in this PR (API, the month-end hook of the daily job, and the web screens). Source: the integrated companies proposal, item 5 ("a frozen monthly record of the scores for comparison"). Requirement text: docs/plans/2026-11-28-companies-report-center-automation.md, row K7 and automation item 8.

## Depends on
K5 (#651, migration 0878) and K8 (#670, 1180) in this stack. K7 keeps what the K5 score said; it does not compute a second score.

## Design as built (additive, migration 1181, mirror db/sql/1181)
1. Table `company_score_history`: one row per company and month (`period` = first day), total, base, rank, rank_of, the factor lines (custom ones included) and the manual adjustment as frozen. Append only: no grant to the app role, the definer role has SELECT and INSERT only. A month already frozen for a company is skipped.
2. Freeze: `POST /reports/company-score/freeze {period, reason}` computes the K5 score of every active company and stores it through `admin_company_score_freeze` (System Admin or all-regions settings delegate, reason, audited as `company_score_freeze`, month not in the future). It is a manual admin call in this PR. "Built from the daily site snapshots" is read as the data as it stands when the freeze runs; no new snapshot table.
3. Read: `GET /companies/{id}/score/history?months=` (newest first, `change` and `direction` against the previous frozen month) and `GET /reports/company-score/history?period=YYYY-MM` (that month's ranking). Needs `contractors` view; no new right.
4. The web trend card, the month picker and the automatic month-end run of the daily job are in this PR (last section).

## Safety
Additive. No permission, role or default change. No AI. Nothing public. No CHANGELOG.md or contract version edit in the spec PR.

## Tests
API: trend helper (up, down, flat, none, month parsing) and the endpoints (validation, reason, one write per company and month, frozen rows cannot be updated, audit). Not run locally: the API DB tests (CI).

Job path: `test/company-score-history.test.ts` runs the daily job, checks the month that ended is frozen once and that the app role cannot call the job function.

Docs in this PR: this spec, HANDOVER, relations-map, openapi paths and Versions line.
Arabic changelog entry (PR body only): سجل شهري مجمّد لدرجات الشركات مع اتجاه التغيّر مقارنةً بالشهر السابق.

## Automatic month-end freeze and web (included)
The daily job freezes the previous month (Africa/Tripoli) through `company_score_freeze_job`, which only runs with `app.via='job'`. The daily job has no person or region scope, so a probe compares real row counts with what the job sees and aborts on any mismatch (the `job_failed` alert fires). Web: trend on the company card, month ranking, and a manual freeze button for the settings page.

# Spec: monthly frozen company score history and trend (K7)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## Depends on
K5 (#651, migration 0878) and K8 (#670, 1180) in this stack. K7 keeps what the K5 score said; it does not compute a second score.

## Design as built (additive, migration 1181, mirror db/sql/1181)
1. Table `company_score_history`: one row per company and month (`period` = first day), total, base, rank, rank_of, the factor lines (custom ones included) and the manual adjustment as frozen. Append only: no grant to the app role, the definer role has SELECT and INSERT only. A month already frozen for a company is skipped.
2. Freeze: `POST /reports/company-score/freeze {period, reason}` computes the K5 score of every active company and stores it through `admin_company_score_freeze` (System Admin or all-regions settings delegate, reason, audited as `company_score_freeze`, month not in the future). It is a manual admin call in this PR. "Built from the daily site snapshots" is read as the data as it stands when the freeze runs; no new snapshot table.
3. Read: `GET /companies/{id}/score/history?months=` (newest first, `change` and `direction` against the previous frozen month) and `GET /reports/company-score/history?period=YYYY-MM` (that month's ranking). Needs `contractors` view; no new right.
4. The web trend card, the month picker and the manual freeze button are in this PR (last section).

## Safety
Additive. No permission, role or default change. No AI. Nothing public. No CHANGELOG.md or contract version edit in the spec PR.

## Tests
API: trend helper (up, down, flat, none, month parsing) and the endpoints (validation, reason, one write per company and month, frozen rows cannot be updated, audit). Not run locally: the API DB tests (CI).

Docs in this PR: this spec, HANDOVER, relations-map, openapi paths and Versions line.
Arabic changelog entry (PR body only): a frozen monthly record of company scores with the direction of change compared with the previous month.

## Month-end and web (included)
The freeze is manual: a System Admin or an all-regions settings delegate freezes a month from Settings, with a reason, audited. There is no automatic month-end run: the daily job has no person or region scope, so it cannot read the rows the score is computed from. Web: trend on the company card, month ranking, and the manual freeze button on the settings page.

## Done (verified 2026-12-09)

- Frozen monthly history table, append-only, one row per company and month: migration 1181_company_score_history.
- Manual freeze with reason and audit through the admin function: migration 1181 (admin_company_score_freeze).
- Read endpoints for one company’s history with change and direction, and one month’s ranking: migration 1181 and the reports module.
- Web trend card, month picker and the manual freeze button: the company card and the settings page.

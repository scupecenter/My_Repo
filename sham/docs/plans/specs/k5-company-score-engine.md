# Spec: company score engine with factor settings and a bounded manual adjustment (K5)

Status: DRAFT-SPEC (no code in this PR). Approved by the owner (relayed by Main 2026-11-28 15:32). Requirement text: docs/plans/2026-11-28-companies-report-center-automation.md, row K5: "Score engine with factor settings, manual factors, notes and a bounded manual adjustment with required reason; 'Manual' badge". Default weights from the same file: schedule 25, quality 25, snags 10, delays 10, cost of delay 10, completed work 10, compliance 5, responsiveness 5 (all editable, sum 100).

## What exists (main)
- `ContractorPerformanceService` (migration 0180): computed on read, nothing stored. Per company: issues and delay days, snags (total, open, overdue, returned), quality inspections (total, failed), orders (total, open), contract (active, end date, days left). Levels ok / amber / red / insufficient from thresholds in Settings (`contractors.performance`). The dashboard scorecard reads the same report.
- Company page (#621) and Companies tabs (#615); documents and compliance (#620).

## Design (additive, one migration, no change to the existing report)
1. Factor catalogue (code, label EN/AR, source: `computed` or `manual`, weight). Eight factors above. Stored as a guarded setting `companies.score` (like `contractors.performance`: version, If-Match, reason, audit). Weights must be integers 0 to 100 and sum to 100.
2. Each factor yields 0 to 100 (higher is better), or no value when there is not enough data (`min_sample` of the existing thresholds). A missing factor is left out and the others are re-weighted, shown as such.
3. Computed factors read only existing numbers: quality = 100 minus the failed share; snags = 100 minus the overdue share (half) and the returned share (half); delays = from delay days of issues against a ceiling in the setting; completed work = share of closed orders; compliance = contract in force and documents valid (#620). Schedule, cost of delay and responsiveness have no complete source today: they start as `manual` factors, entered per company with a note, until K8 reads them from records.
4. Manual input table `company_score_inputs` (party, factor, value 0 to 100, note, entered by, at; append only, latest wins). Bounded manual adjustment on the total: at most plus or minus the bound in the setting (default 10 points) with a required reason, audited, shown with a "Manual" badge and the reason on hover. Never changes a factor, only adds one visible line.
5. API: `GET /companies/{id}/score` (factors, weights, values, source, notes, total, adjustment) and `GET /reports/company-score` (ranking rows); `PUT /settings/company-score` (weights, bound, ceilings). `POST /companies/{id}/score/inputs` and `/adjustment` need a new right? No new right: the existing edit grant of `contractors` for all regions, as the contractor rules settings use. No permission or role change.
6. Web: Score tab on `/companies/:id` (#621), score column in the Ranking tab (#615), Settings screen for weights; EN and AR; the dashboard scorecard (K6) reads the same total.

## Safety (owner rules)
Additive only. No permission, role, grant or default change. Hide, never delete (inputs are append only). No AI features. Nothing public. No CHANGELOG.md or contract `version:` edit.

## Open questions for the owner (not blocking the draft)
1. The formulas of the computed factors above are proposals: confirm or give the rule per factor. 2. Bound of the manual adjustment (proposed 10 points). 3. Which of schedule, cost of delay and responsiveness should be manual first, or is a source record meant (then K8)?

## Tests planned
API: weights sum check, re-weighting with a missing factor, manual input latest wins, adjustment bound and required reason, audit, region visibility. Web: Score tab, badge, settings form; EN and AR.

Connections checked: performance report and thresholds, dashboard scorecard (K6), #615, #620, #621, K7 history (freezes this total monthly), K8 (custom factors).
Docs in this PR: this spec. Code PR adds HANDOVER and relations-map lines, openapi paths.
Changelog entry (PR body only): Company score engine: factors with adjustable weights, manual inputs with notes, and a bounded manual adjustment with a mandatory reason and a "manual" chip.

## Revised design (owner rule relayed by Main 2026-11-28 16:08: everything automatic) and as built (migration 0878, mirror db/sql/819)
No factor is typed. The manual factor input of the first draft (table `company_score_inputs`, `POST .../score/inputs`) is dropped. Only the bounded adjustment stays (plus or minus 10 by default, a reason is required, audited).
- Schedule (25): the company's tasks with an SLA (`task_instances` of the party, due date = `due_date`, else `sla_target_date`; rules waiting for confirmation are left out). Late = finished after the due date, or still open past it. Score = on-time share.
- Delays (10): late days of those tasks plus the delay days of its issues, against the ceiling in days (default 30 = 0).
- Cost of delay (10): late days x the daily penalty rate (setting of the SLA penalty, per company override allowed) as a share of the company's PO value (K2b `po_value`); the cost ceiling in percent (default 10) scores 0. Without a rate or a PO value the factor has no data and the others are re-weighted.
- Quality (25), snags (10), completed work (10), compliance (5): from the contractor performance report, as in the first draft.
- Responsiveness (5): per site where the company has tasks and an approved access permit exists (permit type kind `access`): days from the access date (`valid_from`) to the first `actual_start`. Within the grace (default 7 days) is good; later, or not started after the grace, is a problem. Score = share of good sites. The date the company was assigned (first audit log row that set the party on the task) is shown as the average days from assignment to access; it does not lower the score, because the wait for access is not the company's delay.
- Settings (audited, If-Match): weights (sum 100), adjustment bound, delay ceiling, start grace, cost ceiling.
- A factor with no data is left out and the rest re-weighted; a company with no data at all has no total.

## Cap choice (2026-11-29)
The cap of the manual adjustment is a choice in Settings > Contractors: plus or minus 5, 10 or 20 points, or no limit (stored as `adjust_bound` 5, 10, 20 or 100; default 10; the total stays between 0 and 100). The reason is always required, and every adjustment is audited and shown with the Manual badge. This replaces the free number 0 to 50.

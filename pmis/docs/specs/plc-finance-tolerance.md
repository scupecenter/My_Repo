# PLC finance tolerance contract (carrier #3914)

Status: rule slice plus stored-settings wiring landed in this carrier
(2026-12-14): settings `pmo.plc.tolerance` (off by default, admin save
with reason, version and audit; a locked cap is never removed or
loosened, refusal naming its source), `GET/POST
/pmo-baseline/plc-tolerance/settings`, compute-only `POST
/pmo-baseline/plc-tolerance/assess` reading the stored caps only (the
body carries no caps, escalation target or window), and the Settings >
Baseline card in Arabic and English. Migration 9923 is extended in
place, mirror byte-identical, no new migration number. Mobile surface
and the decision record door follow in the same carrier in waves.
No new PR, no closure, no force, no migration in this slice — the
11720 numbering collision between #3916 and #4015 is untouched here
and stays with those carriers' owners. No completion claim: the 140
PLC items and 72 acceptance tests are reconciled item by item in the
Master PLC tab; this slice proves the finance rules only, and
operational acceptance stays 0/72 until full green CI and exact-head
audit PASS on a merged carrier.

## Ownership

#3914 owns baseline, cost matching and earned value (9680–9686,
9923). PLC (#3916) owns the life-cycle template/version and the
per-project copy and consumes this contract; there is no second
finance engine and no second variance calculator — numbers come from
`evmAnalysis`/`varianceBreach` in `pmo-evm.rules.ts`, and earned value
stays behind its validity gate (approved baseline + cost match).
Change/closure stays in #3915, WBS in #3873, notifications in #3889
as a contract only. AI/Ask is proposal + diff + draft only; external
finance data is governed read; no write outside the system in the
first release.

## Rules proved here

1. Tolerance limits (PLC-069): time, cost, scope, quality, benefit
   and risk caps per project, stage and WBS package within higher
   caps (system, organisation, portfolio, project type). Narrowest
   cap wins; absolute and relative forms both apply, whichever bites
   first. A locked higher cap is never loosened below, and the
   refusal names the locking source. A relative cap without a
   baseline value, mixed units, and a dimension with no cap at all
   all refuse — never read as zero or unlimited; the safe default
   is closed.
2. Commitment verdicts (PLC-070, PLC-T39): inside tolerance the
   project manager manages and reports. A forecast breach escalates
   before commitment. An actual breach stops anything that would
   increase it until an explicit decision. Silence and timeout are
   never approval, and the requester never approves their own
   escalation.
3. Anti-splitting (PLC-071, PLC-T40): requests for the same project,
   stage, WBS package and dimension inside the window are summed
   cumulatively, so slicing one commitment into pieces under the cap
   is detected as one breach. A baseline variance records planned,
   forecast and actual separately with cause, impact and correction,
   opens a decision, and never rewrites the baseline or the past.
4. Reversing entry (PLC-T47, PLC-090): a financial entry is
   corrected by a new reversing entry — negated amount, same
   project/stage/package/currency, stated reason and actor,
   deterministic idempotency key so a retried batch reverses once.
   The original is never deleted or rewritten; double reversal and
   reversing a reversal refuse.
5. Earned value against tolerance: forecast cost deviation (EAC −
   BAC from this carrier's own analysis) is judged against the cost
   tolerance before commitment. Unavailable earned value (no
   approved baseline, no cost match, incomplete labour cost, no
   progress source) returns its reasons and declares no verdict:
   unavailable is never within tolerance by default.

## Proof

`pmis/apps/api/test/plc-finance.test.ts` (pure) proves narrowest-cap
resolution with absolute/relative whichever-first, locked-cap
loosening refusal naming the source, the three commitment verdicts,
silence/timeout/self-approval refusal, cumulative splitting
detection with window and stage scoping, variance-opens-decision,
reversing-entry shape and double-reversal refusal, earned-value
escalation and unavailable-never-zero, and the AI/external guard.
Database doors, API and surfaces proceed in waves inside the
existing carriers, each merge gated on full green CI and exact-head
audit PASS. This carrier is dirty against main with red CI on its
pre-slice head; conflict resolution with main belongs to the merge
wave and is not forced here.

## Budget, reserve and unified governance layers (initiation, 2026-12-14)

One budget model in this carrier (migration 12078 expanded in place,
mirror byte-identical): cost baseline = base estimate + contingency
reserve (known risks, project-manager controlled inside the existing
tolerance caps); total budget adds management reserve (unknown unknowns,
released only by a governance decision). Funding is named (source,
amount, currency) and a funding gap is reported, never assumed away.
`POST /pmo-baseline/plc-budget/assess` is compute-only;
`POST/GET /pmo-baseline/plc-budget/budgets`, `GET .../budgets/{id}` and
`POST .../budgets/{id}/drawdown` persist the register with append-only,
idempotent, audited drawdowns; a reserve is never overdrawn in the door,
contingency inside tolerance is managed and reported, and management
reserve (or any drawdown outside tolerance) needs an approved decision
by someone other than the requester — silence and timeout never approve.

Governance layers are unified over the existing quorum:
portfolio/programme/project/stage/gate are layers of the one
`pmo.plc.governance` decision policy (quorum, majority, veto, abstention,
absence). A layer (`layers` in the stored settings, defaults when absent)
only sets an amount ceiling and a quorum floor and may reference an
external approval-quorum area by name (`pmo_stage_gate`, `pmo_demand`) as
a contract; it never re-implements that area's quorum. Amounts past a
layer ceiling escalate to the next layer. `POST
/pmo-baseline/plc-governance/layer` resolves the deciding layer from the
stored settings only. Change control and programme/portfolio structures
stay with their own carriers and consume these contracts; nothing is
duplicated from them. Checking, audit, CI, merging and operational
acceptance remain separate.

## INIT-02 Business Case finance limits (2026-12-14)

`assessPlcBusinessCaseFinance` judges the money side of the one Business
Case in #3864: budget cap, contingency, approval limit, cost/benefit
tolerance and sensitivity. Forecast tolerance or approval-limit breach
escalates to the lead Sponsor before commitment; budget-cap breach stops
increase until an Executive/board decision; an unset cap refuses, never
unlimited. Roles follow decisions 318–320 (lead Sponsor accountable and
Charter signatory, one Executive as board chair/case owner, Senior User
benefits/acceptance, Senior Supplier feasibility/resources/quality,
Controlling PMO above the PM without overriding Sponsor, board or
independent acceptance; silence is never approval). Compute only, no
write, no new migration, no parallel finance engine. Door:
`POST /pmo-baseline/plc-business-case-finance/assess` (admin read,
strict schema, unknown fields refused; the verdict approves nothing
and silence/timeout never approve).

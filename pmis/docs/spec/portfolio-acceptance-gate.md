# Portfolio acceptance gate — live ledger

Master item 8351, Decision 267. Verified live 2026-12-13 against actual
`main` @ `b677a8cdd286` and the open PMO carriers. This file is the gate
ledger: it records what is proven, where, and what still blocks the gate.
It claims nothing that the named carrier does not contain.

## Counting rule

- **Pass** — proven today by an executable test in its carrier.
- **Partial** — built in an existing carrier, but that carrier is
  conflicted (`dirty`), has no completed CI on its exact head, or the
  behaviour is dependency-gated until another carrier merges.
- **Gap** — not built, or built but the end-to-end behaviour is not
  enforced/proven anywhere.

A pass in a carrier is **not** a pass on `main`. The gate passes only
when every row passes on actual `main` after the carriers merge, and
the full combined test passes on that `main`.

## Actual main today

`main` @ `b677a8cdd286`: 12 checks, 10 success, 2 failure
(Secrets (gitleaks); Connect Mobile iOS unsigned build). Of the PMO
carriers only #2488 (projects + `portfolio_rollup()`) is merged.
#3913 is open, mergeable, `blocked`, exact-head CI in progress at
verification time (8 success, 1 neutral, API + Web in progress).
#3870 is open `blocked` (4 success, 1 neutral; no API/Web check).
#3488, #3863, #3864, #3865, #3868, #3871, #3872, #3874 and #3916 are
open `dirty` (conflicted with current main); all except #3863 show
only the neutral Graphify check on their exact head, #3863 shows
10 success / 1 failure / 1 neutral. No new PR is opened for this gate;
work stays in the existing carriers.

## The 28 rows

| # | Criterion | Carrier | Status | Evidence / blocker |
|---|---|---|---|---|
| 1 | Authorized user sees only their portfolio's projects | #3913 | Pass (carrier) | `pmo-foundation.test.ts`: member-projects equals exactly the 3 portfolio projects |
| 2 | Non-member sees no projects/portfolios | #3913 | Pass (carrier) | same test: outsider `project_ids` is empty |
| 3 | Rollup totals equal drill-down (portfolio → projects → sites) | #3913 | Pass (carrier) | acceptance-gate test: rollup totals equal projects/sites list lengths (2/2) |
| 4 | Reconciliation rollup vs site-direct within bound | #3913 | Pass (carrier) | same suite: `reconciled: true`, bound 0.01, deviations 0 |
| 5 | Demand intake + scoring | #3863 | Partial | carrier `dirty`, 1 failing check on exact head |
| 6 | Funding decision with quorum/human gate | #3916 (+#3863) | Partial | carrier `dirty`, no CI on exact head |
| 7 | Accepted demand creates exactly one project | #3916 | Partial | once-only guard built; project queued until #3913 merges; carrier `dirty` |
| 8 | Execution returns live to portfolio (dashboard drill-down) | #3870 + #3913 | Partial | #3870 `blocked`, no API/Web check on exact head |
| 9 | Benefit realization returns to portfolio | #3864 + #3913 | Partial | benefit link answers 422 `unmerged_dependency` until #3864 merges; #3864 `dirty` |
| 10 | Capacity / allocation across projects | #3868 | Partial | carrier `dirty`, no CI on exact head |
| 11 | Stage-gate decisions across projects | #3871 | Partial | carrier `dirty`, no CI on exact head |
| 12 | Rebalancing runs (increase/decrease/hold/terminate) | #3913 | Pass (carrier) | acceptance-gate test: member 403, duplicate project 422, run records increase+hold with reasons, reads back by id, moves no project by itself |
| 13 | Gate decision reaches owner, kill/hold needs explicit human confirmation | #3916 | Partial | notify + manual-confirm built; carrier `dirty` |
| 14 | Kill/Hold enforced on live execution state | #3916 | Partial | built 2026-12-13 in #3916 `516215f6042e`: decision alone changes nothing; manual explicit confirmation applies project on_hold/terminated, site on_hold/cancelled, refuses and stays pending when the subject is absent; carrier `dirty`, no CI on exact head |
| 15 | PMO type Controlling vs Directive changes behaviour | #3865 + #3916 | Partial | type + governance routing built; both carriers `dirty` |
| 16 | Type never hides features/settings | #3865 | Partial | `gates_features/gates_settings: false` built; carrier `dirty`, no CI |
| 17 | Portfolio operator completes full cycle without execution screens | #3913 | Pass (carrier) | operator test: rename, members, assign project/site via portfolio API only |
| 18 | Operator capabilities off by default, settings-gated | #3913 | Pass (carrier) | operator test: 403 before enable, works after, own portfolio only |
| 19 | Portfolio-only member, no site roles, works fully | #3913 | Pass (carrier) | acceptance-gate test: dashboard-view-only member reads portfolio/projects/sites/rollup |
| 20 | Plain member cannot edit site records | #3913 | Pass (carrier) | operator/member test: site PATCH and unassign return 403 |
| 21 | Scheduled review cycle | #3874 + #3916 ticks | Partial | scheduled reports/ticks built, off by default; carriers `dirty` |
| 22 | Live decision log for the review cycle | #3871 + #3916 | Partial | decision/audit records built in carriers; no live end-to-end proof on one head |
| 23 | PMO-type wiring into approval routing | #3916 | Partial | `pmo_governance_route` branches by type; carrier `dirty` |
| 24 | Unification: one portfolio model, no second model | #3913 + #3488 | Partial | adapter views proven in #3913 test; #3488 still `dirty` |
| 25 | Shared metrics dictionary with ref_date, live values | #3913 | Pass (carrier) | 11 definitions, computed value + `computed_at` asserted |
| 26 | Unknown budget reported unavailable, never zero | #3913 | Pass (carrier) | alerts test asserts `budget: "unavailable"` |
| 27 | Termination releases funding/allocations/demand | #3913 + #3872/#3868/#3863 | Partial | pipeline records steps `blocked` with carrier PRs until they merge |
| 28 | Full combined test passes on actual main | main | Gap | main has 2 failing checks and the PMO carriers are unmerged |

## Reconciled count

28 rows = **11 pass (carrier) / 16 partial / 1 gap** (row 28 only; row 12 proven in carrier, row 14 built in #3916). On actual
`main`, 0 of the 28 pass end-to-end today: only #2488 is merged, so
rows 1–27 are not live on main and row 28 fails. This recount uses
the counting rule above (conflicted or CI-less carrier = partial);
it supersedes the earlier 15/9/4 tally, which counted built-but-
conflicted carrier work as pass.

## Verdict

**Gate NOT passed.** What remains, in order: resolve conflicts and
get exact-head CI green on #3488, #3863, #3864, #3865, #3868, #3871,
#3872, #3874, #3916; merge the carriers in their binding order
(#3913 before #3874; #2488 already merged); then run the full combined test on the resulting actual
main and re-verify all 28 rows there. Nothing here needs a new PR.

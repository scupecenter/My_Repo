# Committee policy mapping report (COMMITTEE-POLICY-MAPPING-REPORT)

> **HISTORICAL RECORD — RECOMMENDATIONS EXPIRED (marked 2026-12-16).**
> This file is a 2026-12-05 snapshot only. Its verdicts, gaps and
> follow-up recommendations are superseded and must not be acted on.
> Corrections verified against GitHub on 2026-12-16:
> - #1480 (approval limits, migration 1420) **merged on 2026-12-12**; the
>   statements below that approval limits are "not on main yet", are carried
>   by open PRs, or remain "the one unbuilt" policy are expired. No claim
>   about feature completeness is made here.
> - The headline finding below (no `committee`/`quorum` code, table,
>   setting, contract path or UI on `main`) and gap 2 (no multi-signer
>   n-of-m quorum) are **expired**: `main` now carries an approval-quorum
>   engine (migration `9124_approval_quorum_hook`, settings UI
>   `sham/apps/web/src/pages/settings/QuorumPolicies.tsx`,
>   `sham/docs/spec/pmo-stage-gates.md` quorum section) and steering-
>   committee code (`sham/apps/api/src/pmo-path/plc-creation22/project-initiation.ts`).
>   No current committee/quorum completeness claim is made here.
> - The evidence file cited below as
>   `docs/spec/claude-md-decisions-preserved.md` is **not present on
>   `main`** (`sham/docs/spec/claude-md-decisions-preserved.md` returns
>   404 on `main`); citations to it are historical and unverifiable on
>   `main` and must not be relied on as current evidence.
> - #421 was closed without merging (2026-12-09) and #1943 merged
>   (2026-12-07); see `containment-review-2026-12-05.md` beside this file.
>   The migration count of 487 cited there is likewise stale: `main`'s
>   `sham/apps/api/prisma/migrations/` directory held 935 entries at this
>   check (934 migration directories plus `migration_lock.toml`).

Checked 2026-12-05 against `main` (`fe0e4b9b36`). This report maps every
"committee-like" decision policy in the system to the mechanism that actually
carries it, so no policy is left implied or duplicated.

## Headline finding [expired 2026-12-16 — see banner]

There is **no committee entity** in the system: no `committee`/`quorum` code,
table, setting, contract path or UI exists on `main` (searched
`apps/api/src`, `apps/web/src`, `contracts/openapi.yaml`, docs, EN + AR).
Collective decisions are deliberately modelled with the fixed two-level
approval rule plus groups, the responsibility matrix and delegations — see the
mapping below. Building a separate committee object would duplicate those
mechanisms and break the fixed rule, so the correct closure is this mapping,
not new code.

## Mapping: policy → carrier on main

| Committee-style policy | Carrier on main | Evidence |
|---|---|---|
| Who may decide (membership) | Roles & Responsibilities + Responsibility Matrix; a person/role/group holds L1, L2, or both | `docs/spec/claude-md-decisions-preserved.md:50` (owner decision 2026-11-01); `apps/api/src/matrix/`, `apps/api/src/roles/`, `apps/api/src/groups/` |
| Number of decision levels / quorum | Exactly two levels, fixed, not configurable: L1 Data Entry submits, L2 Data Reviewer & Approver decides finally; rejection returns to L1 with a mandatory note | `claude-md-decisions-preserved.md:50,162` |
| Same person on both sides (self-approval) | Allowed only when explicitly granted both levels; step-up, flagged in KPIs and audit, shown in advance on the matrix screen (B5) | `claude-md-decisions-preserved.md:50` |
| Conflict-of-interest exception | QC snags: raiser/finder/fixer can never approve closure or decide evidence (403 `self_approval_forbidden`, migration 0056, D230b) | `claude-md-decisions-preserved.md:50` |
| Substitute member (absence) | Delegations with scope and expiry | `apps/api/src/delegations/` |
| Amount-based authority (who may approve how much) | **[Expired 2026-12-16]** Was specified as guarded setting `approvals.limits` (register/role/level/currency/max_amount, 409 `approval_limit_exceeded`) and not on main at the 2026-12-05 snapshot; carrier #1480 (migration 1420) has since merged (2026-12-12). #979 (migration 3820) was also open at spec time; its current state is not asserted here | `docs/plans/specs/final-s5-approval-limits.md` |
| Four-eyes for destructive admin acts | Data reset requires System Admin without delegation, step-up, reason, typed phrase, four eyes, expiry, backup precondition | `apps/api/src/settings/data-reset.service.ts:49` |
| Identity-change decisions | Email/phone change = pending request decided by System Admin or all-regions `users.edit` delegate, never own, audited, reason required | `claude-md-decisions-preserved.md:48` |
| Expense approval | Finance L2 approves; a custodian never approves their own expenses (Q512) | `docs/spec/open-questions.md:492` |
| Escalation when no holder | Notification policy: approvals to the level holder, escalation to Team Lead; no-holder is mandatory/immediate to System Admins (Q603) | `docs/spec/open-questions.md:578`; `docs/ops/notification-policy.md` |
| Audit of every decision | Before/after audit on profile, matrix, delegation, settings and approval actions | `claude-md-decisions-preserved.md:48,50,140` |

## Gaps / follow-ups (owned elsewhere, not duplicated here)

1. **[Expired 2026-12-16]** Approval limits were described at the
   2026-12-05 snapshot as the one unbuilt committee-style policy carried
   by open PRs; #1480 has since merged (2026-12-12), so that description
   and its "no new row needed" recommendation no longer apply.
2. **[Expired 2026-12-16]** At the snapshot no multi-signer (n-of-m) quorum existed by design: the two-level rule is
   a fixed owner decision. If a true committee vote is ever wanted, it needs a
   new owner decision superseding 2026-11-01 — it must not be added silently.

## Verdict

**[Historical verdict, expired 2026-12-16]** At the 2026-12-05 snapshot
this report was recorded as complete as a mapping, with approval limits
carried by an open PR. That verdict is superseded (see banner above) and
must not be used as a current completeness claim.

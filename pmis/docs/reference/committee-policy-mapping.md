# Committee policy mapping report (COMMITTEE-POLICY-MAPPING-REPORT)

Checked 2026-12-05 against `main` (`fe0e4b9b36`). This report maps every
"committee-like" decision policy in the system to the mechanism that actually
carries it, so no policy is left implied or duplicated.

## Headline finding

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
| Amount-based authority (who may approve how much) | Not on main yet; specified as guarded setting `approvals.limits` (register/role/level/currency/max_amount, 409 `approval_limit_exceeded`); carriers #1480 (migration 1420) and #979 (migration 3820) were open at spec time | `docs/plans/specs/final-s5-approval-limits.md` |
| Four-eyes for destructive admin acts | Data reset requires System Admin without delegation, step-up, reason, typed phrase, four eyes, expiry, backup precondition | `apps/api/src/settings/data-reset.service.ts:49` |
| Identity-change decisions | Email/phone change = pending request decided by System Admin or all-regions `users.edit` delegate, never own, audited, reason required | `claude-md-decisions-preserved.md:48` |
| Expense approval | Finance L2 approves; a custodian never approves their own expenses (Q512) | `docs/spec/open-questions.md:492` |
| Escalation when no holder | Notification policy: approvals to the level holder, escalation to Team Lead; no-holder is mandatory/immediate to System Admins (Q603) | `docs/spec/open-questions.md:578`; `docs/ops/notification-policy.md` |
| Audit of every decision | Before/after audit on profile, matrix, delegation, settings and approval actions | `claude-md-decisions-preserved.md:48,50,140` |

## Gaps / follow-ups (owned elsewhere, not duplicated here)

1. **Approval limits** remain the one unbuilt committee-style policy; it is
   already specified and carried by open PRs (see table). No new row needed.
2. **No multi-signer (n-of-m) quorum** exists by design: the two-level rule is
   a fixed owner decision. If a true committee vote is ever wanted, it needs a
   new owner decision superseding 2026-11-01 — it must not be added silently.

## Verdict

COMMITTEE-POLICY-MAPPING-REPORT is complete as a mapping: every committee
policy is either carried on `main` (table above), carried by an open PR
(approval limits), or explicitly excluded by a fixed owner decision
(n-of-m quorum). No code change belongs in this item.

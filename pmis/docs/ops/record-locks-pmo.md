# Record locks on PMO objects

The record locks of the PMO objects (migration 10200, P4-1, P4-2, P4-3, P4-5). The six PMO kinds — project, baseline, gate, benefit,
contract, risk — lock in the same `entity_locks` store as the record locks, with the same right: a scope admin per object scope, and
only a System Admin unlocks a lock placed by someone else.

## Automatic freeze on approval (P4-2)

When a baseline version is approved, the baseline freezes at once: the trigger `record_lock_baseline_approved` on `baseline_versions`
calls `record_lock_system_freeze('baseline', <version id>, 'Baseline approved', <approved_by>)`. A frozen baseline changes only through
the change board. The trigger never fails the approval: if the lock store does not yet carry the kind, or no actor was recorded, the
freeze is skipped and audited as `entity_lock_freeze_skipped`.

## Gate-decision lock (P4-3)

When a gate decision is recorded, the decision locks at once: the trigger `record_lock_gate_decision` on `pmo_stage_gate_decisions`
calls `record_lock_system_freeze('gate', <decision id>, 'Gate decision recorded', <decided_by>)`. A recorded decision cannot be
edited or deleted; the decision log is immutable. The trigger never fails the recording, for the same reason as above.

## Activation

The triggers attach when the PMO tables exist. `record_lock_attach_pmo_hooks()` attaches them and reports what it attached; it is
re-runnable. The migration calls it once at the end; migrations run in numeric order, so when the PMO bundles (9795 stage gates, 9680
baseline) merge before the next deploy, the triggers attach in the migration. If a PMO bundle lands in a later deploy, run
`SELECT record_lock_attach_pmo_hooks();` again after it lands — until then the approvals and decisions are recorded but not frozen,
and the deploy log shows `no PMO tables yet`.

## Lock indicator on the boards (P4-5)

The `PmoLockBadge` component reads the lock of a project or a baseline and shows the same badge as the record screens. Mount points,
once the portfolio board lands (#3870): the project cards and the baseline rows of `Pmo.tsx`, with kind `project` or `baseline` and
the project or baseline id. The lock and unlock events of PMO objects notify the portfolio board and are recorded in the audit
evidence pack (L4-3).

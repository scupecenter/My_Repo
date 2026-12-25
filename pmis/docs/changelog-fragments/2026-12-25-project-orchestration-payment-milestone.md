# Project orchestration and payment milestones (999695)

Master decision 585, items 165-166. Settings `pmo.project_orchestration`
(off by default, every `require_*` true) wire the existing engines into one
chain: PLC initiation package -> approved initiation plans (risk, resource,
quality, communications) -> WBS with mandatory dictionary on publish ->
stage gates (`idea`, `business_case`, `plan` by default) -> steering
committee. Events at project create, package approve, plan approval, gate
decision and activation are emitted once through the audit log and the
integration outbox dedupe key. While enabled, a trigger on `projects`
refuses activation with the missing links named, beside the 12085 guard.

Payment milestones live on the existing WBS milestone node: a valid PO
(procurement record), an approved IPC (invoices record naming that PO and
covering the amount) and independent approval are required before pay or
close, enforced by CHECK, guard trigger and the
`payment_milestone_transition` door. The computational milestone weight is
opt-in (`stage_definitions.weight_computational` over the 10030 weight);
weighted progress and EVM stay unavailable while it is not configured, and
EVM remains the 9681 answer. Auto-date reads CPM, predecessor and milestone
task dates and reports the approved baseline variance read-only.
`can_execute` is hard false everywhere: a human approves and executes.

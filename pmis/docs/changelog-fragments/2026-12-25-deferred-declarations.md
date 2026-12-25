# Deferred declarations (2026-12-25, owner decision)

The following are formally **DEFERRED**: declared here so nobody claims them
as wired, and so their absence never blocks merging the current carriers.
Each one starts only on a new owner decision, inside its owning carrier,
over the existing engines (no parallel table, engine or committee), with
settings closed by default and a negative test.

## AI capability names (carrier #4440)

- **DEFERRED**: `Impact Evaluation`, `Risk Review` and `Governance Memo` are
  not wired under those names for change_control. The wired capability is the
  registered draft/review entry only, proposal-only, hard `can_execute=false`,
  human approval (HITL). Naming or wiring the three deferred names is future
  work, not a merge blocker.

## Post-approval register effects (Outbox) — implemented, not deferred

- Owner decision 2026-12-25 executed items 173-177 in this carrier
  (migration 999998): `tenders -> contract` (approved + Awarded opens a
  draft contract), `acceptance -> snag` (approved + Fail opens a quality
  snag entry draft), `warranty -> CWO` (approved + claim Raised/Accepted
  opens a corrective work order entry draft) and `daily -> EVM` (approved
  daily report writes earned value into the matching EVM control account
  period). All ride the one existing `automation_event_outbox`, deduped,
  settings-gated by `automation.orchestration` and closed by default;
  targets are drafts for human completion, never approved in place.

## Link triggers

- **Declared manual/suggestive (item 177)**: `link_triggers`
  only propose a new version of a linked record; a human applies or dismisses
  the proposal through the normal door. They never write automatically, are
  off by default, and must not be described as link automation until an
  owner decision wires selective activation.

## Invoices to 3-Way Match

- **DEFERRED**: the automatic post-approval effect
  `invoices -> 3-Way Match` is not wired. No invoice approval creates a
  3-Way Match record or blocks payment automatically today; the existing
  match check stays warning/manual until an owner decision unifies the
  3-Way rule, the block-payment setting and the IPC link in its owning
  carrier, settings-gated and closed by default, with a negative test.

## Implemented in this carrier (not deferred)

- Register folding: all 45 operational registers fold into the 4 category
  sub-headings (Quality & Safety 11, Procurement/Finance/Contracts 10,
  Engineering & Delivery 12, Risks/Change/Benefits 12); none sits at the
  top level. `staff_competencies` folds into Quality & Safety,
  `field_assignments` into Engineering & Delivery, and `pmo`/`workload`
  into Risks/Change/Benefits, with no register, permission or record lost.
- The 7 matrix-only definitions (`procurement_hlc`, `permits_hse_te`,
  `permits_hse_acq`, `permits_hse_om`, `quality_te`, `site_creation`,
  `daily_plan`) never appear in the operational register lists: the menu
  registers heading refuses them and the API catalogues list enabled
  definitions only.
- Readiness is one screen key, `readiness`, opening the one
  `readiness_handover` register; there is no second readiness entry and no
  `readiness_handover` screen key.
- Settings doors: the old doors keep working as redirects to the one
  canonical Settings door, including `automation` -> `alerts/automation`
  and `ai/write` -> `ai/config`; no old door is left uncovered.

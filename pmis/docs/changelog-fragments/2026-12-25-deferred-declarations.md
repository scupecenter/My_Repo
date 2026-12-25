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

## Post-approval register effects (Outbox)

- **DEFERRED**: automatic effects `tenders -> contract`,
  `acceptance -> snag`, `warranty -> CWO` and `daily -> EVM` are not wired.
  The register links and fields exist and are used manually; no approval
  creates the downstream record automatically today. When wired, they ride
  the one existing Outbox/register engine, settings-gated and closed by
  default.

## Link triggers

- **DEFERRED as automation, declared manual/suggestive**: `link_triggers`
  only propose a new version of a linked record; a human applies or dismisses
  the proposal through the normal door. They never write automatically, are
  off by default, and must not be described as link automation until an
  owner decision wires selective activation.

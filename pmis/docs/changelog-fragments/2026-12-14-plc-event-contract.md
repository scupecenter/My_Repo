# Project Life Cycle transition event contract (PLC-079/080/082/083/086/101)

- One confirmed low-risk stage-transition event (`pmo` /
  `plc_stage_transitioned`) with project, life-cycle version, decision and a
  deterministic occurrence key, emitted in the transition's own transaction
  through the existing `automation_emit_event` intake (#3471). Redelivery
  duplicates no decision, notification or audit row; a failing consumer
  leaves the outbox pending without reverting the transition; simulation is
  a dry run; compensation is a new authorised decision that never deletes
  the original. Gate approval, activation, commitment and safety are refused
  on this event. Spec: `docs/specs/project-life-cycle-event-contract.md`.

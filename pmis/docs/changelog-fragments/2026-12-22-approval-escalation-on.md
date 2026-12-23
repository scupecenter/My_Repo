# Approval escalation scheduled loop seeded OFF (fail-closed) (99985)

- The approval-escalation tick (9920) now runs on the hourly step behind
  `gated('approval_escalation', ...)` with the single-operation lock, and
  its `job_registry` row is seeded OFF (fail-closed) (migration 99985 (renumbered from 99996 because 99996 is state_kind_colours on main), sorting after 9920).
- Not a blind opening: `approval_escalation_tick()` returns 0 while the
  `approvals.engine` switch is off (OFF by default), so enabling the engine
  is the one activation decision; the registry row remains the admin pause.
- E2E proof in `approval-engine-f.test.ts`: engine off notifies nobody,
  engine on notifies the waiting holder exactly once (idempotent), and the
  scheduled hourly loop runs the same tick.

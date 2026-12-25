# Canonical engine priority, Cross-Control sources, pmo-wbs boundary (items 29-31)

- One canonical engine priority everywhere: `link_triggers` 10,
  `derive_rules` 20, `automation_flows` 30, `alert_rules` 40, unified across
  the engine-adapter defaults, the Automation Tower settings defaults and
  `AUTOMATION_ENGINE_PRIORITY`. Daily dispatch runs the engine steps in that
  order. Conflict resolution is settings-aware (disable/reprioritise),
  suppresses echoes and duplicates, and returns an audit decision per
  reaction (winner, loser, reason).
- The tower master and per-engine switches gate emission fail-closed:
  with the tower or `automation_flows` off, or tower settings unreadable,
  `automation_emit_event` / `automation_emit_dispatch` /
  `automation_outbox_drain` do not deliver; events stay queued or pending in
  the one Outbox and the suppression is audited (migration 999995). Stored
  exact-old-seeded tower settings move to the canonical priorities and
  `derive_values` is gated by the tower master and `derive_rules` switches
  (migration 999901).
- The Cross-Control card reports each baseline, risk and allocation source
  explicitly as present or missing (`missing_sources`), keeps approval
  required when a source is missing, matches registers exactly first, and
  audits the card view through `log_audit_write`.
- The pmo-wbs sole-owner boundary is enforced by tests: the wbs21 layer
  makes no direct core WBS writes, and AI draft approval needs a real grant
  held by a different person.

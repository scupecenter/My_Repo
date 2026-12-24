# Automation reliability OPS-01..OPS-05 (migration 99958)

- OPS-01: echo/ping-pong guard on the one event intake
  (`origin_actor`/`correlation_id`/`hop_depth`/`max_hop_depth` envelope,
  journalled decisions, cycles and over-hop events suppressed).
- OPS-02: field-conflict policy per connector/record type/field
  (`pmis_wins`/`external_wins`/`manual_review`) with a manual review
  queue and screen.
- OPS-03: saga/compensation step ledger with retry limits, reverse
  compensation and admin alerts past the limit.
- OPS-04: scoped expiring service identities for scheduled work and
  automatic ownership transfer on departure/disable without widening
  scopes or permissions.
- OPS-05: dry-run before activation showing affected records and
  would-send notifications without executing; optional database gate
  requiring a fresh dry-run before a rule switches on.

Complete settings on Settings > Alerts > Automation reliability
(`automation.reliability` key, registry-declared). API
`/settings/automation-reliability`, contract `0.15.99958`. No new
permission key. Spec: `docs/spec/automation-reliability-ops01-05.md`.

# Engines hub completion

- APPROVED-12: unified calendar/comments/data-quality registry, door
  migration plan with parity + rollback, and data-quality gate.
- PLATREV-26: integration-hub monitoring (connector health, sync lag,
  error rate, capped retry backoff, guarded dead-letter replay, alerts),
  connectors off by default.
- Surface `settings/engines-hub` with stored hierarchical settings
  (`engines.hub`), scoped records, outbox and trigger tick; migration
  12085 with byte-identical mirror, RLS forced, no new permission key.

# Integration outbox reliability (9995)

The 9572 transactional outbox gains a stable `dedupe_key` through one enqueue door (a repeated or no-op
effect is one pending row, never two), attempt counting with a claim lease, a recorded `last_error` with
backed-off retry, and a visible dead-letter state at the attempt cap. Dead outbox rows appear on the Dead
letter screen beside dead deliveries and are requeued by an admin with a reason (audited); there is no
discard for an outbox row, so a parked decision is retried or stays visible. The delta feed carries the
`dedupe_key` as the receiver's stable identity. Migration 9572 itself is unchanged.

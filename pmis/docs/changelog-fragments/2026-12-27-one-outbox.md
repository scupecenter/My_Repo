# One outbox for integration and ERP (#3336, migration 9999991)

The parallel `integration_outbox` table is gone. Every non-ERP user of it —
register/link change triggers, delta/tombstone feeds, the fanout
claim/done/fail doors, dead-letter and admin requeue, outbound
build/fanout, rollback batch reads, the share-link mirror, the Teams
decision event and project orchestration emit — now writes and reads the
one `automation_event_outbox` (source `integration`, beside source `erp`),
with existing rows migrated state-preserved and delivery history rebound
to the automation sequence by foreign key. The automation drain never
dispatches integration/ERP rows; they keep their own claim and counters.
Door names, signatures, job gates and return shapes are unchanged.

# Deliverable to acceptance test link (LS-1 item 8)

Migration 1772 (mirror `db/sql/1772_deliverables_acceptance_link.sql`), stacked on the Acceptance Tests & Commissioning register (G-2, migration 1131). Additive: one `register_links` row. No table, no grant, no permission change.

## Why it is separate
1087 declared `deliverables.acceptance_record_id -> acceptance_tests`, but its INSERT only writes the row when the target register exists. On main the acceptance register did not exist yet, so the row is missing there. With G-2 the register exists, and this migration writes the row (idempotent, ON CONFLICT DO NOTHING). The field itself (`deliverables.acceptance_record_id`, optional text) already exists from 1087.

## What the row gives
The generic link machinery of 0409: the record picker on the deliverable form, the Related records panel on both sides, the orphan report and the filters. Check (`enforce`) stays off; switch it on in Settings after the orphan check, like the other links.

## Decisions kept
payment_ref and change_ticket_id stay plain text fields (no links), per the LS-1 row decision.

## Tests
register-links.test.ts: the row is declared, points to acceptance_tests, not enforced, and the migration runs twice without error.

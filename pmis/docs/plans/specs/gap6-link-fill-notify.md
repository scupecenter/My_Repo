# Approval-fill notifies the owner of the filled record (GAP-6)

Status: built. Contract: 0.15.4204. Migration: 4204 (`4204_register_link_fill_notify`, mirror `db/sql/4204_register_link_fill_notify.sql`).

## What it is

When a record gets its final approval, the link-fill trigger (0772) copies a field into the empty field of the record
it links to and writes an audit row. From now on the owner of the filled record is also told: one in-app notification,
kind `register_link_fill`, titled "A value was filled from an approved record", linked to the filled record, naming
the field and the approved record it came from. The value chain was complete; the human notice was missing (registers
review 2026-12-05, §4.5, GAP-6, LOW).

## Rules (the database decides)

- The notification goes to the filled record's creator (`created_by`) — the record is still in `entry`, so its creator
  is its owner (the same precedent as the triage notice, 339: `reg_notify(r.created_by, 'triage_decision', ...)`).
  A filled record with no creator gets no notice.
- One notification per filled record per approval (one per target field filled, in the same loop as the fill itself).
- The notice is independent of the audit row: the audit is written only when `app_actor()` is set; the notice is sent
  whenever a fill happens, including approvals made without a signed-in actor.
- Nothing else changes: the fill rules, the guards (entry state, empty target field, non-empty source value) and the
  audit row are untouched. The trigger still fires only on the transition into `approved`.

## Contract

`NotificationKind` gains `register_link_fill` (in-app only). The API's inbox kinds (`notifications.service.ts`,
`KINDS`) gain it too, so the inbox lists the notice under its own kind and accepts it as a filter — otherwise any kind
the database writes that the contract does not list is shown as `system`. Mail forwarding is not added: the
mail-kinds catalogue is a separate opt-in the owner can add later.

## Tests

`link-fills-apply.test.ts` (link fill trigger): after the approval that fills the empty record, exactly one
`register_link_fill` notification exists for its owner, linked to the filled record; the approval whose target field
was already set (no fill) adds no second notice. The existing fill assertions are unchanged.

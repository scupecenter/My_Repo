# Gap 16: typed record link on a daily-plan row

## Problem
A daily-plan row is a site on a day. It cannot point at the register record the work is about (an order, a permit, an issue), so people retype numbers in free text.

## Decision
Two nullable columns on `daily_plan_rows`: `linked_register_key` and `linked_entity_id` (the logical record, like `document_slots.register_entity_id`). Both or none. One link per row. Switch `ui.features` > `daily_plan_link.record_link`, off by default.

## Rules
- Limited to the site: the record must be a current record of an enabled register with the same site and region as the row. Another site gives 422 `not_found`.
- The caller must be in scope of the register module and region (`reg_user_in_scope`), else 422 `forbidden`.
- While the switch is off, setting a link is 422 `link_disabled`; clearing is always allowed.
- Nothing is blocked and no record is changed. Audited with before and after (`daily_plan.row_changed`).
- Reading: `record_link` {register_key, entity_id, label, href}. The label is given only to a person in scope of the register; the id pair carries no data.

## Existing data
The columns are new, so every existing row is unlinked and nothing needs checking before enforcement. A later deletion of a record leaves an unresolved link that shows without a label.

## Migration
4135, additive (two columns, a check, an index, one helper), `dp_save_row`, `dp_row_json`, `dp_audit_row` and the ui.features seed/validation patched in place by text anchor.

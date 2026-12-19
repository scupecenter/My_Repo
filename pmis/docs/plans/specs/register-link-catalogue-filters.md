# Register link catalogue: picker labels and filters in Settings (contract 0.15.4103, migration 4102)
Status: built in this PR, stacked on `link-rule-editor.md` (0.15.4102). Additive. No new table, column, role, policy, permission key or grant. Audit follow-up: backend params (0410) had no Settings UI.

## What
`register_links.label_fields`, `data_in` and `data_not_like` (migration 0410) decide what the link picker shows and offers, and what the check on save accepts: the labels (`a|b` first not empty, `field>key` a key of the record the field points to, `@party` the company of the record) and the filters (only records whose field is one of these values; leave out records whose field matches a pattern). They were seeded by migrations only: the catalogue never returned them and the save door never accepted them.

- `register_link_catalogue()` also returns `label_fields`, `data_in`, `data_not_like` of every link.
- `admin_register_link_catalogue_save(links, reason, version)` accepts them, optional, per link: a missing key keeps the value, a JSON null clears it. Checked: up to 8 labels (a field code, `a|b`, `field>key` or `@party`); each filter up to 20 active fields of the target register with 1 to 50 values of up to 200 chars. The whole list is validated before anything changes, as before; nothing is removed and a link keeps its register, field and target.
- Settings > Register links: each row shows the labels and the number of filter lines, and an editor (reason and audit, the same dialog as the switches) edits them. Empty labels: the register title; empty filter: no filter. EN/AR.

## Reuse and host
The same table, doors, screen, ETag, reason and audit (`register_links_update`). Both functions are patched in place (stored text, anchors asserted, idempotent). The picker (`register_link_options`, `register_link_rules`) and the check on save already read the columns; they follow at once. No new permission key or role: the existing settings admin guard.

## Guards (unchanged)
System Admin or an all-regions delegate of `settings`; reason, ETag, audit; a link is switched off, never removed. Rollback: clear the setting (null) with a reason.

## Not covered
- `target_register`, `target_record_type`, `target_state` stay read-only (declaration data, unchanged).
- The filters narrow what the picker offers and what the check accepts; they are not an access rule (RLS is untouched).

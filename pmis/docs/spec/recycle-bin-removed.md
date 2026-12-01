# Item 29: the Recently removed index in the recycle bin, read only (migration 1486, contract 0.15.1486)

Owner approval: the 30-item list ("موافق على 30 بالكامل", Ahmed 17:58:01, relayed by Main); reader grant under the standing settings-door rule; Main 18:37:51 ordered the four kinds.

## What it does
Settings > Registers > Recycle bin gets a fourth block, "Recently removed": counts per kind and one table (item, kind, when and by whom, reason) of what was removed inside the retention window of the existing setting `recycle_bin.settings`. Kinds: deleted users (`users.deleted_at`), deleted matrix cells (audit `matrix_cell_delete`), retired library form templates (audit `library_form_template_retire`) and deleted register columns (audit `register_field_delete`). A user and a matrix cell link to their screens; a form template links to the forms library.

## Rules
- Read only, System Admin only, one reader `recycle_bin_removed_json()`; the only SQL grant is EXECUTE for the app role. No table, column or row level security change.
- Newest first, at most 500, with the count of each kind. The name comes from the audit before-image when the kind has no own row.
- Alert rules and saved views are NOT listed: their deletes write no audit row and keep no marker. A separate small change (an extra audit insert in their delete paths) needs the owner's yes.

## Rollout
Applies to the Recycle bin screen for System Admin. Does not apply to non-admins, to restoring (nothing is restored here), or to alert rules and saved views.

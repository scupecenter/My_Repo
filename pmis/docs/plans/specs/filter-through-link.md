# Filter through a link, one hop (links review gap 4)
Status: built in this PR. Read only. No migration, table, column, key or setting.

## What
The filter builder of a register list (and so saved views, export of a view and every screen that uses the register filter catalog) offers extra fields: for each active declared link of the register (`register_links`, at most 5, in sort order) the filterable fields of the linked register (`in_filter`, active, at most 30 per link). Field id: `lk_<link field>__<target field>`. The group in the builder is "Through <link label>: <target register>" (EN and AR).
Example: Invoices filtered by the state or contractor of the order they link to.

## How it is safe
- The condition is compiled by the same compiler as every other field: the expression is built here from fixed SQL, the codes are bound parameters, values are bound parameters. No new operator.
- The value is read from the current linked record (`is_current`, matched by entity id) with the caller's own row security, so a linked record the caller may not read gives an empty value and matches nothing.
- A link is offered only to a System Admin who also has the view right on the target register's module. Other users do not see the `lk_` group; widening it later is one condition in the catalog query.
- A saved view that uses an `lk_` field whose link was switched off or removed answers `unknown_field` (422) like any removed field; nothing is dropped silently.
- Hidden or inactive fields, and fields not marked filterable, are not offered. Reads through `reg_data_for`, the same projection as list and export, so derived columns are included and read only.
- One hop only. No link of a link.

## Not covered
- Sorting and grouping by a linked value, and showing it as a column (the lookup column of #2023 does that).
- Global search by a linked value.
- Cost: one scalar subselect per condition used on the page (index on `register_records (register_key, entity_id)` used by the lookup). A view that uses many conditions on a large register is slower; the caps (5 links, 30 fields) bound the catalog only.
- Not run locally; CI is the first run.

## Rollout
No flag. Rollback: revert the PR; a saved view that already uses a `lk_` field would need that condition removed (the field is no longer in the catalog).

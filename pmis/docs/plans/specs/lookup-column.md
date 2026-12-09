# Lookup column: a value of the linked record (contract 0.15.3904)
Status: built in this PR. Additive. No new table, no new column, no trigger, no permission key, no setting. Off by default: a register has no lookup column until an admin adds one.

## Why
A link fill copies from the holder of a link into the linked record. The other direction (show the PO number of the linked order on this record) had no column type. A copy would go stale and would need a trigger (the register_records row-trigger budget is nearly used), so the value is resolved when the record is read.

## What
- Column type `lookup` (Settings > Register columns). Stored as a text column, derived (nobody types it), options `{"format":"lookup","link_field","source_field"}`. `link_field` is a declared active link of the register (Settings > Register links). `source_field` is an active column of the register that link points to.
- Refused when saved: an undeclared link, a link to `financial_advances` (its amounts are hidden by rule), a source that is a table, a file or another lookup, a required lookup, a change of type to or from `lookup`.
- Resolution: `reg_lookup_apply(register, data)`, called at the end of `reg_data_for` (patched in place). The linked record is the current record of the link target in the link's target state and record type. The reader needs the view right of the target register's module in the record's region and the region read rule. Otherwise the value is empty. Same test as the link picker and the link check.
- No stored copy: `register_records.data` never holds the key (a typed value is refused as for any derived column).

## Where it shows (all through reg_data_for)
Record list and record detail, the export of a register (Master export and view exports), saved-view display, the list filter (`in_filter`), the list search (`q`), the template prefill. Reuse: the link declarations (`register_links`), `reg_data_for`, the derived-column rules, the auto-number and scan column wrappers (same door, renamed body).

## Not covered (named, not hidden)
| Case | Why | Row |
|---|---|---|
| Global search (`/search`) | reads `search_register_text` over the stored data | a later row can add the linked value to that text |
| Sort by a lookup column | the register list has no column sort (fixed order by creation); a saved view stores a sort preference only | none needed until a column sort exists |
| A lookup of a lookup | refused by design (no chains, no loops) | none |
| A lookup of a Financial Advances record | refused by design (hidden amounts) | none |
| Import of the column | derived columns are not typed, as for computed and auto-number | none |

## Load and safety
One lookup of the column list per record read of a register, and one read of the target record per lookup column that has a link value. No write, no loop (the resolver reads raw data of the target, never reg_data_for). Rollback: deactivate the column (it stops resolving at once, nothing to undo in the data).

## Grants (listed)
EXECUTE on `rcol_check_lookup`, `reg_lookup_apply` and `admin_reg_field_save` to pmis_definer; `admin_reg_field_save` also to pmis_app (as before); EXECUTE on the renamed `admin_reg_field_save_lookup` revoked from pmis_app.

## Tests
API `register-columns.test.ts` (settings checks, read-only, keeps type, value read through an approved procurement record when the test database has one); web `registerColumns.test.tsx`. SQL runs first in CI.

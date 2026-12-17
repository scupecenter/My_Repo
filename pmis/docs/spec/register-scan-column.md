# Register column type: scan

Migration 1509 (mirror `db/sql/1509_register_scan_column.sql`), API 0.15.1509. Additive. Part of FINAL-C2 (more field types).

## What
- New column type `scan` in Settings > Register columns. Stored as a text column with options `{"format": "scan"}`; `rcol_eff_type` reports it as `scan`.
- The record form shows the existing camera scan button next to the text input (barcode, QR or serial label). A hardware scanner or the keyboard still type into it. The value is plain text.
- A scan column keeps its type like a computed or auto-number column (no conversion).

## Choices
- `rcol_eff_type` is patched in place, idempotent, anchored on the auto-number entry. `admin_reg_field_save` is wrapped once more (the previous body is renamed to `admin_reg_field_save_cur`, not edited).
- No new table, grant or permission change. EXECUTE is unchanged apart from the wrapper, which keeps the existing grants.

## Not run
The migration SQL and the DB-backed test in `register-columns.test.ts` need Postgres and were not run locally.

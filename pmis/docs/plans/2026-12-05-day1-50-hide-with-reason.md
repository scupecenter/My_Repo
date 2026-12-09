# DAY1-50 protected columns, phase 2: hide a column with a recorded reason

Status: built (migration 8071, contract 0.15.8071). Stacked on phase 1 (migration 1876, the dependency report).

## The ask
The columns screen hid a column by switching off its four visibility switches with a fixed, generic reason.
Phase 2 makes a hide a recorded decision: the admin types why, and the screen keeps the reason, the time and
the user. Every value the column holds is kept; a hide only removes the column from the places it is listed.
This follows the recorded design decision "column delete = hide while keeping old values; applies to new data only".

## Design
- New nullable columns on `register_fields`: `hidden_reason`, `hidden_at`, `hidden_by`, `hidden_prev`
  (the four switches before the hide). No default, so existing rows are untouched.
- New doors, owner `pmis_definer`, `REVOKE ALL FROM PUBLIC`, executed by `pmis_app` (the pattern of `094`):
  - `admin_reg_field_hide(register, code, reason, version)`: calls the existing `admin_reg_field_save` for the
    switches (so every existing rule, the version check and the audit of a column change apply), then stores the
    record and writes its own audit row `register_field_hide`. A natural key of the template stays in the
    template (`kept_in_template`). A protected column can be hidden; deleting it stays refused.
  - `admin_reg_field_unhide(register, code, reason, version)`: puts the four switches back as they were
    (a column that had all off returns in the list), clears the record, audits `register_field_unhide`.
  - `admin_reg_field_lifecycle(register)`: read-only map of the hide state by column code.
- Trigger `register_fields_hidden_clear`: when a list, filter or export switch is turned on by any other path,
  the hide record is cleared so it never goes stale.
- Existing functions (`admin_reg_field_save`, `admin_reg_field_delete`, `rcol_json`, `reg_fields_admin_json`) are
  not replaced. The API merges the lifecycle map into each field of `GET /registers/{key}/fields`.
- API: `POST /registers/{key}/fields/{code}/hide` and `/unhide`, body `{reason}`, optional `If-Match`.
  Same access as the other column doors (System Admin or a delegate of `fields.edit`). No step-up: nothing is
  deleted and it is undone with one call. No change to roles, permission keys or table access.
- Web: the Hide / Show button opens a dialog with a required reason; the row shows a chip with the reason and date.
  English and Arabic keys under `regcols.*`.

## Tests
- Web: `registerColumns.test.tsx` (hide and show through the dialogs, the reason shown on the row), `localSignIn.test.tsx` (route list).
- API: `register-columns.test.ts` (reason, access, 412, audit, restore, trigger). Needs a database; run by CI.

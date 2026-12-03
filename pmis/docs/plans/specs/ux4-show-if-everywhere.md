# UX-4: show-if rules in the other places (display only)

Built on #1155 (show-if rule per register column, migration 1002). This change carries the same rule to the places #1155 listed as remaining.

## Where the rule applies
- Register grid cell editor: a cell whose rule does not hold for its record shows blank and takes no inline edit (same test as the record form: other column values, record state, viewer role).
- Register bulk dialog: a column that has a rule shows a note that records where it is hidden still take the value.
- Site Master columns: every Master view (list, wide table, grid) shows a blank value when the column's rule does not hold for the row. A rule uses other Master columns of the same row (by column order) and the viewer's roles.
- Site custom fields: the site fields panel and the admin edit form hide a field when its rule does not hold for the site. A rule uses other site custom fields (by code) and roles. A required field has no rule.

## Not changed
No server code reads a rule for validation, rights, saving, export, search or templates. A hidden value is kept and is not protected. No permission key, role or grant of an existing function changes.

## Data and API
- Migration 4760 (mirror `db/sql/4760_show_if_site_custom.sql`): `show_if` (jsonb, NULL = always shown) on `master_columns` and on `field_definitions`. No new table.
- New functions: `show_if_rule_check` (shared check), `admin_master_col_show_if_set`, `admin_field_show_if_set` (both SECURITY DEFINER, `calc_require_admin('fields', true)`, reason, version check, audit row) and `show_if_rules_json` (read, SECURITY DEFINER). Grants are listed in the PR.
- Contract 0.15.1004: `GET /show-if`, `PUT /show-if/master/{ord}`, `PUT /show-if/custom/{id}`.

## Settings
Settings > Site Master columns: a "Show-if rules" section lists the Master columns and the site custom fields with an editor (reason, audited), the same editor as the register columns without the record-state part.

## Tests
API `show-if-site.test.ts`; web `showIfEverywhere.test.tsx`; route lists in `localSignIn.test.tsx`.

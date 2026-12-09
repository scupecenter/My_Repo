# Link column in the column dialog (LS-3, A14)

Status (checked against main 2026-12-09): 0 of 3 points executed, 3 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Option "Make this column a link to a record of another register" in the column dialog: not found in RegisterColumns.tsx or en.json
- Save creates the Text column then adds one register-links catalogue entry: not found
- Only for System Admins with can_edit, on create, for Text only: not found


Status (checked against main 2026-12-04): partly built or renamed since, 1 of 2 identifiers and paths it names exist in the code. Check the code before relying on the rest.

No migration, no new route, no new column type. Web only.

The columns dialog (Settings > Register columns, the grid column admin) gets the option "Make this column a link to a record of another register" for a new Text column. Saving creates the column (`POST /registers/{key}/fields`, type text) and then adds one entry to the link catalogue (`PUT /settings/register-links`, enabled, enforce off, not same-site). Picker, Related records panel and orphan report follow from the 0409 mechanism.

Only for System Admins who can edit the catalogue (`can_edit`), only on create, only for type Text. Existing text columns are linked in Settings > Register links as before.

Rollout: applies to every screen that opens the register column dialog (both callers). Does not apply to the site master columns of the Studio (custom fields of sites): their links are link types of `record_links`, not register links.

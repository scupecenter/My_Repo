# Link column in the column dialog (LS-3, A14)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

No migration, no new route, no new column type. Web only.

The columns dialog (Settings > Register columns, the grid column admin) gets the option "Make this column a link to a record of another register" for a new Text column. Saving creates the column (`POST /registers/{key}/fields`, type text) and then adds one entry to the link catalogue (`PUT /settings/register-links`, enabled, enforce off, not same-site). Picker, Related records panel and orphan report follow from the 0409 mechanism.

Only for System Admins who can edit the catalogue (`can_edit`), only on create, only for type Text. Existing text columns are linked in Settings > Register links as before.

Rollout: applies to every screen that opens the register column dialog (both callers). Does not apply to the site master columns of the Studio (custom fields of sites): their links are link types of `record_links`, not register links.

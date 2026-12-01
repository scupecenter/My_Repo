# Hidden custom fields on register records

Problem: the register reads (`registers.service.ts` baseSelect) sent `custom` raw, so a custom field that the caller's field rule marks `hidden` was visible on the record, the list and the versions, while sites, site master, custom fields, exports and logs already honoured the rule.

Rule (no change to the permission model): `FieldPermission` per role or profile (migration 006), resolved by `app_resolve_field_access(app_actor(), field)`; no rule means edit; the best of the caller's roles wins; System Admin sees every field (as the Custom fields list does).

Built:
- `registers/hidden-custom.ts`: `hiddenCustomCodes(db, entity)` and `withoutHidden(custom, hidden)`.
- `registers.service.ts`: the record DTO (single read, list, versions) drops the hidden keys, one lookup per register key per request. Entities come from the existing `FIELD_ENTITY` map (procurement, gecol, hlc, permits, quality, issues, risks, change control, readiness, as-built, meetings, RF design, acquisition, contractors).
- `filter-catalog.service.ts`: a hidden custom field is not offered as a register filter or sort (so it cannot be probed by filtering).
- `templates.service.ts`: a prefilled template leaves a hidden custom column empty.

Not changed: writes (`reg_save_record` merges `custom || patch`, a hidden value is never wiped by a role that cannot see it), read and edit semantics, grants, the field rules themselves.
Checked, no change needed: history (register steps carry no data), logs and master export (already filter by field rule), search (reads `data` only).
Rollout: every register with custom fields (list above). Does not apply to site custom fields (already enforced) or warehouse item custom fields (own reader).

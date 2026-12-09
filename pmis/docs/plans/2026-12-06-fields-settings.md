# GAP2-10: Fields (Settings > Workflow > Fields)

2026-12-06. Gap report 2, item GAP2-10 (fields).

## The gap

The custom field definitions (table `field_definitions`, list values in `field_list_values`) cover nineteen entity
types with a full audited API (contract 0.15.264 read, 0.15.267 the `admin_save_field` write door). In the browser an
admin could manage only two of them: site fields through the Site Master columns, and register fields through the
register columns. Fields of **tasks, milestones and gates** could not be listed, added, edited or deactivated without
SQL, so in practice the feature did not exist for them (benchmark: other tracker tools let an admin add a custom field to any
record type from Settings).

## What is built

Settings > Workflow > Fields (System Admin), next to the Site Master columns:

- Entity switch: tasks, milestones, gates. Site fields and register fields are linked to their own doors, not
  duplicated. For tasks an optional task code narrows the list (`task_code` of the contract); an empty one means the
  field of every task.
- The list: code (with its task scope), label, type, required mark, the template/export/filter flags, the status.
  Inactive fields are behind the "Show inactive" switch (`include_inactive`, admin only, as the API rules say).
- Add: code (small letters, digits, underscores; checked before save and again by the server), labels EN+AR, type,
  task scope, section, sort order, validation (min/max for numbers, length and pattern for text), a default value,
  list values for list and multi-list, and the three usage flags. `POST /custom-fields`, 201, reason.
- Edit: everything above except code and type — a field holding values cannot be re-typed or re-keyed, so they are
  fixed on creation. `PATCH /custom-fields/{id}` with the read ETag as If-Match, reason.
- Deactivate / reactivate: `PATCH is_active` with a reason; a field is never deleted and its values stay on the
  records. A deactivated field leaves the default list and shows behind the switch.
- Every write passes the step-up the server asks for (the shared dialog resumes the request).

No migration, no table, no grant, no permission key: the door, the audit and the template regeneration already exist
in the API. The data-reset plan needs no new rows (no new table).

## Files

- `apps/web/src/api/customFields.ts`: the hooks (list, create, update; template catalogue invalidated on write).
- `apps/web/src/pages/settings/FieldsSettings.tsx`: the page.
- `apps/web/src/pages/settings/Settings.tsx`: the `fields` section of the workflow tab (admin only) and the route.
- `apps/web/src/pages/settings/settingsWhereUsed.ts`: the where-used row of the section.
- `apps/web/src/mocks/handlers.customFields.ts`: the stateful mock store (the site pair moved here from
  `handlers.siteColumns.ts`, plus task, milestone and gate seeds; POST/PATCH with reason, If-Match and step-up).
- Tests: `FieldsSettings.test.tsx` (7), `e2e/fields-settings.spec.ts` (EN, AR, 390px).

## Deliberately not in this PR

- The site and register field doors (they exist and are linked).
- Role lists of a field (`visible_to_role_ids` / `editable_by_role_ids`): a permission surface, kept for a separate
  prepare-only decision.
- Master export column mapping of a task field (the 187-column rule of the Master); site fields only, as today.

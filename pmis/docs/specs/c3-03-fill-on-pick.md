# C3-03: fill on pick

Source: deep review area 3 row C3-03 (on link selection, auto-fill the configured fields from the linked record), area 4 F11 (same reader, read-only until save).

## Decision
A Setting, "Fill on pick", OFF by default (empty seed). No mapping is guessed: an admin lists rows. Stored as the settings key `pick.fills` `{version, rows}` like `derive.rules` (no table, no RLS change).

Row: `register_key`, `link_field` (a declared link of the register), `field` (an own field, not the link), `source_field` (a field of the linked register), `enabled`.

## Behavior
- Picking a record in a generic link select (also via a suggestion chip) calls `GET /registers/{key}/pick-fill/{link_field}?entity_id=`.
- The form fills only fields that are empty at that moment, never the link itself, never overwrites typed values. Filled fields show the chip "Filled from the linked record"; editing a field removes its chip. Nothing is saved until the form is saved, and the server save stays the source of truth.
- A failed read fills nothing and shows no error.

## F11: derived preview (area 4)
The same call also returns `preview`: for each enabled derive rule of this register that reads the picked link field from the register of the picked record, the value the record will show after save (`pick_derive_preview()`, same rules and sources as `derive_values()`: one field, or the company of the record). The form shows it read-only under the link ("Shown after save"); nothing is stored by the preview and the server save stays the source of truth. Same rights as the fill (view of both registers, a record the caller may read), audited `pick_fill_read`.

## Server
- `pick_fills_json()`: rows, version, registers with fields and links (Settings screen; admin.settings view).
- `admin_save_pick_fills(config, reason, version)`: System Admin or admin.settings edit, reason, If-Match, validated against `register_fields` and `register_links_of`; errors `unknown_key`, `unknown_register`, `unknown_link`, `unknown_field`, `duplicate`, `invalid`, `too_many`, `required`; audited `pick_fills_update`.
- `pick_fill_values(register, link_field, target)`: SECURITY DEFINER, owner pmis_definer, REVOKE PUBLIC, GRANT pmis_app. Returns only the configured source-field values of the one approved, current, unvoided linked record the caller may read (`app_region_read`), matched on row id or entity id. The API also requires the view of the register and of the target register. Audited `pick_fill_read` with the register, link and field codes, never values.
- No new permission key, role or access widening. The existing link picker already lets the caller see the target record label; this adds only the configured field values.

## Tests
- Web: `pages/settings/PickFills.test.tsx` (mock contract, validation, OFF by default, screen).
- API/SQL: not replayed locally (no PostgreSQL in the build sandbox); CI runs them.

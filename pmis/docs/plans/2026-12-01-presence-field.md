# Who is working: the field-level phase (0.15.1381, migration 1381)

The spec's later phase of `docs/plans/specs/who-is-working.md`: the ping carries an optional `field`, the reads return it, the roster hover card shows it.

- API: `record_edit_presence.field_code` (null = whole record); `edit_presence_ping(text, uuid, text)` replaces the 2-arg ping (default keeps old calls); roster + list return `field`. Validation like the register key.
- Web: a register grid cell edit (grid layout's inline editor) pings with the field code; the drawer keeps its whole-record ping; `RegisterPresence` gains the Editing line with the field label (mapped through the register's own field list); mock + seed carry the field.
- Advisory only: no lock, no permission, visibility or audit change.
- Tests: api `presence.test.ts` field cases (and a dedup of a repeated block the b1 branch carried); Playwright `presence-field.spec.ts` EN/AR.

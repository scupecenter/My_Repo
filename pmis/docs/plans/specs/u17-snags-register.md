# U-17 Snags onto the register engine, first slice (migration 4816)

Today snags have their own tables (snags, snag_photos, snag_types, snag_severities, snag_level_voters), 8 routes, own screens and their own approval path.

This slice, additive and read-only to the live flow:
- list catalogue `SnagSeverity`, copied from `snag_severities` (severities as a list catalogue).
- `snag_register_blueprint`: the fields the register `snags` will carry (module `quality`, 2 levels).
- `snag_register_parity()`: empty when the catalogue matches `snag_severities`; used by the test and by the later data move.

No new permission key, role or access widening. The snag tables, routes, screens and approval path are unchanged and stay the source of truth. There is deliberately no `register_definitions` row yet: a new register row creates Matrix cells and changes the register count the Matrix test pins, so it ships with the change that builds those cells and their grants.

## What remains
1. The `snags` register row, its fields, matrix cells and grants (existing `quality` module rights only).
2. Data migration of `snags` into `register_records` with a parity test (counts, status, severity, dates, ball in court).
3. Photos as photo slots (spec-photo-slots), snag_types as record types.
4. Approval through the level engine in place of snags/{id}/review and approve; `snag_level_voters` mapped to level actors.
5. Routes and screens switched over; the old tables retired in a later reviewed change.

# New-register checklist gate (FINAL-S1)

Extends the links and Settings guard. A new enabled register must ship with its matrix row, Arabic name and field labels, import template and, when it has an expiry date, its expiry alert, in the same PR.

API test `apps/api/test/new-register-gate.test.ts` reads the migrated database. Ratchet file: `apps/api/test/fixtures/new-register-gate-baseline.json` (gaps known when the gate was added; a new gap fails, a fixed gap must be removed from the file).

Categories: no_matrix_row, no_arabic_name, no_arabic_label, no_template, no_expiry_alert.

Not checked, because the database has nothing to check: the dashboard card (no per-register dashboard hook) and the auto-fill rules (no seeded rule set on main). They join the gate when those exist.

No migration, no behaviour change, no permission change.

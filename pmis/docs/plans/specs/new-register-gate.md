# New-register checklist gate (FINAL-S1)

Extends the links and Settings guard. A new enabled register must ship with its matrix row, Arabic name and field labels, import template and, when it has an expiry date, its expiry alert, in the same PR.

API test `apps/api/test/new-register-gate.test.ts` reads the migrated database. Ratchet file: `apps/api/test/fixtures/new-register-gate-baseline.json` (gaps known when the gate was added; a new gap fails, a fixed gap must be removed from the file).

Categories: no_matrix_row, no_arabic_name, no_arabic_label, no_template, no_expiry_alert, no_dashboard_card, no_autofill_rule.

Dashboard card (migration 1981): the per-register hook appends one card `register_<key>` per enabled, active register to the dashboard catalogue (the reader dashboard_settings_json() and the writer admin_save_dashboard_settings() are patched by their stored text, the 1365 pattern). The card shows the approved and the in-progress record counts of the register (GET /dashboard/register-cards, dashboard.view plus the register's module view; the counter filters by the caller's regions). A register card is shown, hidden and ordered per tab in Settings > Dashboard like every other card, so a new register has its dashboard card the moment it exists.

Auto-fill rules: the mechanism is register_link_fills (0772, "approval fills the linked record", edited in Settings, seeded empty by design). The gate requires a NEW register to ship the fill rules of its links in the same PR; the links that predate the gate are in the baseline and shrink as their owners write the rules in Settings.

No permission change. The card hook adds no table, no grant and no role.

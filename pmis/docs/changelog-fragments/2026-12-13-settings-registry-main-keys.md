# 0.15.9657 — Settings registry: the keys seeded on main

Main seeded six settings keys while the settings-registry carrier was open: `approvals.limits`
(1420), `logs.legal_hold` (1844), `connector_sms` and `connector_calendar` (3830),
`rag.thresholds` (4918) and `attendance.config` (9416). All six are declared once in the central
registry with their seed default, validation, global scope, Arabic/English editor labels, owner
door, screen and where-used consumers, so the completeness check stays empty after the main-in
union. No default changes and admin-set values are untouched.

The main-constants registry and code-integrity migrations are numbered 9655 and 9656: migration
directories run in lexical order, so a five-digit directory would run before 9639 creates `settings_registry`, which both migrations insert into.

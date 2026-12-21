# 0.15.9657 — Settings registry: the keys seeded on main

Main seeded thirteen settings keys while the settings-registry carrier was open: `approvals.limits`
(1420), `logs.legal_hold` (1844), `connector_sms` and `connector_calendar` (3830),
`rag.thresholds` (4918), `attendance.config` (9416), `reports.library.suggest_tags` and
`reports.library.show_counts` (10260), `ai.config` (1661), `privacy.masked_fields` (1843),
`registers.link_derive` (8020), `dashboard.portfolio` (2640) and `multi_project.config`
(7226, with the isolation switch from 9445). All thirteen are declared once in the central
registry with their seed default, validation, global scope, Arabic/English editor labels, owner
door, screen and where-used consumers, so the completeness check stays empty after the main-in
union. No default changes and admin-set values are untouched.

The main-constants registry and code-integrity migrations are numbered 9655 and 9656: migration
directories run in lexical order, so a five-digit directory would run before 9639 creates `settings_registry`, which both migrations insert into.

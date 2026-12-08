# P-18 wiring: one central reader for every setting

Status: slice 1 (migration 9153, mirror `db/sql/9153_settings_effective.sql`). Slices 2 and later move the readers onto it, family by family.

## Requirement
Owner ruling (2026-12-08 11:15): every settings category reads the scoped layers through the resolver (scoped layer, then region or company default, then global), not a hand-picked subset. The admin UI shows which layer each effective value comes from. Manual edits stay possible per layer. Security-guarding keys are read-only at the user and device layers.

## Built (slice 1)
- `settings_effective(key, default)`: the value every reader asks for. Order as in 9152: user, device, project, global (the `settings` table), system. With no actor, device or project in the session it is exactly the global row, so background jobs and existing tests keep today's value.
- `settings_effective_info(key)`: `{found, value, scope, locked}` for the caller. No admin right is needed: it answers only for the caller's own context (the verified actor; the optional session values `app.device_id` and `app.project`).
- `settings_layer_locked(key)`: the lock list. `security.*`, `logs.audit.*`, `logs.integrity.*`, `logs.retention`, `*.retention_days`, `data_reset.*`, `ui.training_mode`, `workflow.structural_freeze`. A locked key skips the user and device layers when read, and a trigger on `settings_scoped` refuses a user or device row for it (every writer, not only the admin door). System and project rows still work.
- No new table, role, permission key or grant on a table. The functions are owned by `pmis_definer` and executable by `pmis_app`; `settings_scoped` stays closed to `pmis_app`.

## Next slices
Readers move to `settings_effective` per family (mail and notifications, dashboard and UI, registers and imports, logs, calc and schedules, then the 5 API reads), then the Settings lists screen shows the layer of each effective value. Each slice keeps the result unchanged when no scoped value exists.

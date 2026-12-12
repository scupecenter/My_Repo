# P-18 wiring: one central reader for every setting

Status: slices 1 and 2 (migrations 9153 and 9155, mirrors `db/sql/9153_settings_effective.sql` and `db/sql/9155_settings_readers_wired.sql`).

## Requirement
Owner ruling (2026-12-08 11:15): every settings category reads the scoped layers through the resolver (scoped layer, then region or company default, then global), not a hand-picked subset. The admin UI shows which layer each effective value comes from. Manual edits stay possible per layer. Security-guarding keys are read-only at the user and device layers.

## Built (slice 1)
- `settings_effective(key, default)`: the value every reader asks for. Order as in 9152: user, device, project, global (the `settings` table), system. With no actor it is exactly the global row (no project, no device), so background jobs and existing tests keep today's value.
- `settings_effective_info(key, project, device)`: `{found, value, scope, locked}`. The user layer is the verified actor from the signed session context. The project and the device are never read from a session value (any connection can set one); trusted code passes them as arguments after deriving them from data. `settings_effective_at(key, default, project, device)` returns the value for such code. Both are definer only.
- `settings_layer_locked(key)`: the lock list. `security.*`, `logs.audit.*`, `logs.integrity.*`, `logs.retention`, `*.retention_days`, `data_reset.*`, `ui.training_mode`, `workflow.structural_freeze`. A locked key skips the user and device layers when read, and a trigger on `settings_scoped` refuses a user or device row for it (every writer, not only the admin door). System and project rows still work.
- No new table, role, permission key or grant on a table. The functions are owned by `pmis_definer` and executable by `pmis_app`; `settings_scoped` stays closed to `pmis_app`.

## Built (slice 2, migration 9155)
- View `settings_eff`: the columns of `settings`, one row per key held by the global table or any scoped layer, `value` = the effective value for the caller. With no context and no scoped row it equals `settings` column by column. It runs with its owner's rights; SELECT goes to the roles that already read `settings`.
- `settings_rewire_readers()`: rewrites in place every function in schema public that reads `settings` (FROM or JOIN, no FOR UPDATE or FOR SHARE) to read `settings_eff`. This covers every settings category at once (mail, notifications, dashboard, registers, imports, logs, calc, schedules and the rest), not a hand-picked list. Functions that write the table (INSERT, UPDATE, DELETE, LOCK, TRUNCATE) are left alone: a door that edits the global layer must read the global layer, never one user's override. The `settings_*` family and immutable functions are left alone. So are the getters that feed the settings edit forms (names ending `_json`, `_state`, `_get`): they read the global table, so an admin never saves an effective override back as global. A guard fails the migration (and every later call) if a rewritten body still names the table as `settings.<column>`. Idempotent; keeps owner, privileges and options. Run once at the end of 9155. Any later migration that adds a settings reader ends with `SELECT settings_rewire_readers();`.
- The API reads move too: dashboard alerts strip (`expiry.radar`), data hub (`ui.features`), logs integrity (`logs.integrity.sync_max_rows`, locked), document OCR switch (`documents.ocr_enabled`). The start checklist counts configured global rows, so it stays on the table on purpose.
- Tests: `settings-effective.test.ts`, `settings-readers-wired.test.ts`.

## Next
The Settings lists screen shows the layer each effective value comes from (stacks on #3509).
